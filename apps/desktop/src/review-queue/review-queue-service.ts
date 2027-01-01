import { randomUUID } from 'crypto';
import type { CabinDatabase, StoredReviewJob } from '@cabin/database';
import { fetchReviewContext, GitHubService, redactSecrets } from '@cabin/github';
import { AIProvider, CliProvider } from '@cabin/providers';
import {
  AI_TOOL_LABELS,
  AiLogEvent,
  AiToolId,
  ItemRef,
  ReviewJob,
  ReviewRequest,
  ReviewResult,
  WritingStyle,
} from '@cabin/shared';
import type { ResolvedTool } from '../ai-tool';
import { isSameItem } from '../prefs-service';

export const MAX_PARALLEL = 2;
export const MAX_FAILURES_IN_A_ROW = 3;
export const MAX_FINISHED_JOBS = 300;
const KEEP_FINISHED_MS = 30 * 24 * 60 * 60 * 1000;
const UPDATE_INTERVAL_MS = 200;

type Client = GitHubService['client'];
export type ReviewLogEvent = AiLogEvent & { jobId: string };

export interface BatchSummary {
  ready: number;
  failed: number;
}

export interface ReviewQueueDependencies {
  db: Pick<CabinDatabase, 'getReviewJobs' | 'updateReviewJobs'>;
  /** Null when no token is saved. */
  getClient(): Promise<Client | null>;
  resolveTool(requested?: AiToolId): Promise<ResolvedTool>;
  /** All jobs, at most once per UPDATE_INTERVAL_MS. */
  onUpdated(jobs: ReviewJob[]): void;
  onLog(event: ReviewLogEvent): void;
  /** The queue became empty after at least one review ended by itself. */
  onBatchFinished(summary: BatchSummary): void;
  /** How the user writes. Never rejects. */
  getStyle(): Promise<WritingStyle>;
  /** Replaced in tests. */
  fetchContext?: typeof fetchReviewContext;
  createProvider?(tool: AiToolId): Pick<AIProvider, 'review' | 'writeComments'>;
}

const isRunning = ({ state }: ReviewJob) => 
  state === 'fetching' || state === 'reviewing' || state === 'writing';
const isActive = (job: ReviewJob) => job.state === 'waiting' || isRunning(job);
const hasNoResult = ({ state }: ReviewJob) => state === 'failed' || state === 'cancelled';
const isSameTarget = (a: Pick<ReviewJob, 'ref' | 'tool'>, b: Pick<ReviewJob, 'ref' | 'tool'>) =>
  a.tool === b.tool && isSameItem(a.ref, b.ref);

const NOT_STARTED = {
  state: 'waiting',
  headSha: null,
  outdated: false,
  startedAt: null,
  finishedAt: null,
  result: null,
  error: null,
  seen: false,
} satisfies Partial<ReviewJob>;

/** Runs AI reviews in the main process. The database copy lets it continue after a restart. */
export class ReviewQueueService {
  private jobs = new Map<string, StoredReviewJob>();
  private runs = new Map<string, AbortController>();
  private failuresInARow = new Map<AiToolId, number>();
  private batch: BatchSummary = { ready: 0, failed: 0 };
  private updateTimer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(private deps: ReviewQueueDependencies) {}

  /** Loads the saved jobs and continues with the unfinished ones. */
  async start(): Promise<void> {
    const saved = await this.deps.db.getReviewJobs();
    saved.forEach((job) => this.jobs.set(job.id, job));
    const interrupted = saved.filter(isRunning).map((job) => ({ ...job, ...NOT_STARTED }));
    await this.change(interrupted, this.findExpired());
    this.startNext();
  }

  /** For app shutdown. Running jobs stay unfinished in the database, so the next start repeats them. */
  stop(): void {
    this.stopped = true;
    if (this.updateTimer) clearTimeout(this.updateTimer);
    this.runs.forEach((controller) => controller.abort());
  }

  /** In queue order. */
  list(): ReviewJob[] {
    return this.sorted().map(({ position, ...job }) => job);
  }

  /** Returns one job per request. A pull request that is already waiting or running keeps its job. */
  async queue(
    requests: ReviewRequest[],
    { tool: requestedTool, first = false }: { tool?: AiToolId; first?: boolean } = {}
  ): Promise<ReviewJob[]> {
    const tool = await this.checkReady(requestedTool);
    const positions = [...this.jobs.values()].map((job) => job.position);
    let position = first ? Math.min(0, ...positions) - requests.length : Math.max(0, ...positions) + 1;

    const ids: string[] = [];
    const save = new Map<string, StoredReviewJob>();
    const replaced: string[] = [];
    for (const { ref, title, author } of requests) {
      const same = [...this.jobs.values(), ...save.values()].filter((job) => isSameTarget(job, { ref, tool }));
      const active = same.find(isActive);
      if (active) {
        if (first && active.state === 'waiting') save.set(active.id, { ...active, position: position++ });
        ids.push(active.id);
        continue;
      }
      // A ready result stays until the new one is there
      replaced.push(...same.filter(hasNoResult).map((job) => job.id));
      const { owner, repo, number } = ref;
      const id = randomUUID();
      save.set(id, {
        ...NOT_STARTED,
        id,
        ref: { owner, repo, number },
        title,
        author,
        tool,
        queuedAt: new Date().toISOString(),
        position: position++,
      });
      ids.push(id);
    }
    const saved = this.change([...save.values()], replaced);
    this.startNext();
    await saved;
    const all = this.list();
    return ids.flatMap((id) => all.find((job) => job.id === id) ?? []);
  }

  async cancel(ids: string[]): Promise<void> {
    const finishedAt = new Date().toISOString();
    const cancelled = this.find(ids).filter(isActive);
    const saved = this.change(cancelled.map((job) => ({ ...job, state: 'cancelled', finishedAt })));
    for (const { id } of cancelled) {
      this.runs.get(id)?.abort();
      this.runs.delete(id);
    }
    this.startNext();
    await saved;
  }

  async retry(id: string): Promise<void> {
    const failed = this.jobs.get(id);
    if (!failed) throw new Error('This review no longer exists.');
    await this.checkReady(failed.tool);
    const job = this.jobs.get(id);
    if (!job || !hasNoResult(job)) throw new Error('Only a failed or cancelled review can be tried again.');

    const others = [...this.jobs.values()].filter((other) => other.id !== id && isSameTarget(other, job));
    const position = Math.max(...[...this.jobs.values()].map((other) => other.position)) + 1;
    const saved = others.some(isActive)
      ? this.change([], [id])
      : this.change([{ ...job, ...NOT_STARTED, queuedAt: new Date().toISOString(), position }]);
    this.startNext();
    await saved;
  }

  async markSeen(ids: string[]): Promise<void> {
    const unseen = this.find(ids).filter((job) => !isActive(job) && !job.seen);
    if (unseen.length > 0) await this.change(unseen.map((job) => ({ ...job, seen: true })));
  }

  /** Compares the reviewed commits with heads read at `readAt`. Jobs that started later know better. */
  async updateHeads(heads: (ItemRef & { headSha: string })[], readAt: string | null): Promise<void> {
    if (!readAt) return;
    const changed = [...this.jobs.values()].flatMap((job) => {
      if (!job.headSha || !job.startedAt || Date.parse(job.startedAt) >= Date.parse(readAt)) return [];
      const head = heads.find((candidate) => isSameItem(candidate, job.ref));
      const outdated = head ? head.headSha !== job.headSha : job.outdated;
      return outdated === job.outdated ? [] : [{ ...job, outdated }];
    });
    if (changed.length > 0) await this.change(changed);
  }

  private async checkReady(requestedTool?: AiToolId): Promise<AiToolId> {
    if (!(await this.deps.getClient())) throw new Error('No GitHub token is saved. Add one in Settings.');
    return (await this.deps.resolveTool(requestedTool)).tool;
  }

  private sorted(): StoredReviewJob[] {
    return [...this.jobs.values()].sort((a, b) => a.position - b.position);
  }

  private find(ids: string[]): StoredReviewJob[] {
    return [...new Set(ids)].flatMap((id) => this.jobs.get(id) ?? []);
  }

  /** The only place that changes jobs. Memory changes at once; the returned promise waits for the database. */
  private async change(save: StoredReviewJob[], removeIds: string[] = []): Promise<void> {
    if (save.length + removeIds.length === 0) return;
    save.forEach((job) => this.jobs.set(job.id, job));
    removeIds.forEach((id) => this.jobs.delete(id));
    this.updateTimer ??= setTimeout(() => {
      this.updateTimer = null;
      this.deps.onUpdated(this.list());
    }, UPDATE_INTERVAL_MS);
    try {
      await this.deps.db.updateReviewJobs(save, removeIds);
    } catch (err: any) {
      console.error('[Reviews] Could not save the queue:', err.message);
    }
  }

  private startNext(): void {
    if (this.stopped) return;
    while (this.runs.size < MAX_PARALLEL) {
      const next = this.sorted().find((job) => job.state === 'waiting');
      if (!next) break;
      void this.run(next.id);
    }
    if (this.runs.size === 0) this.finishBatch();
  }

  private finishBatch(): void {
    const summary = this.batch;
    this.batch = { ready: 0, failed: 0 };
    this.failuresInARow.clear();
    if (summary.ready + summary.failed > 0) this.deps.onBatchFinished(summary);
  }

  private async run(id: string): Promise<void> {
    const controller = new AbortController();
    const { signal } = controller;
    this.runs.set(id, controller);
    const update = (changes: Partial<StoredReviewJob>) => void this.change([{ ...this.jobs.get(id)!, ...changes }]);
    update({ state: 'fetching', startedAt: new Date().toISOString() });
    const { ref, tool } = this.jobs.get(id)!;

    let isToolStep = true;
    try {
      const { executablePath } = await this.deps.resolveTool(tool);
      isToolStep = false;
      const client = await this.deps.getClient();
      if (!client) throw new Error('No GitHub token is saved. Add one in Settings.');
      const style = this.deps.getStyle(); // The first time this reads the user's comments, so it starts early
      const context = await (this.deps.fetchContext ?? fetchReviewContext)(client, ref, signal);
      if (signal.aborted) return;
      if (!context.diff.trim()) throw new Error('This pull request changes nothing, so there is nothing to review.');

      update({ state: 'reviewing', headSha: context.headSha });
      isToolStep = true;
      const provider = this.deps.createProvider?.(tool) ?? new CliProvider(tool);
      const run = {
        context,
        prNumber: ref.number,
        executablePath,
        signal,
        onLog: (chunk: string) =>
          this.deps.onLog({ jobId: id, owner: ref.owner, repo: ref.repo, prNumber: ref.number, tool, chunk }),
      };
      const review = await provider.review(run);
      if (signal.aborted) return;
      update({ state: 'writing' });
      const result = await provider.writeComments({ ...run, review, style: await style });
      if (!signal.aborted) this.finishReady(id, result);
    } catch (err: any) {
      if (!signal.aborted) this.finishFailed(id, redactSecrets(String(err?.message || err)), isToolStep);
    } finally {
      if (this.runs.get(id) === controller) this.runs.delete(id);
      this.startNext();
    }
  }

  private finishReady(id: string, result: ReviewResult): void {
    const job = this.jobs.get(id)!;
    this.failuresInARow.delete(job.tool);
    this.batch.ready++;
    const older = [...this.jobs.values()].filter((other) => other.id !== id && isSameTarget(other, job));
    void this.change(
      [{ ...job, state: 'ready', result, finishedAt: new Date().toISOString() }],
      older.map((other) => other.id)
    );
    void this.change([], this.findExpired());
  }

  private finishFailed(id: string, error: string, isToolFailure: boolean): void {
    const job = this.jobs.get(id)!;
    const finishedAt = new Date().toISOString();
    const failed: StoredReviewJob[] = [{ ...job, state: 'failed', error, finishedAt }];

    const failures = (this.failuresInARow.get(job.tool) ?? 0) + (isToolFailure ? 1 : 0);
    this.failuresInARow.set(job.tool, failures);
    if (failures >= MAX_FAILURES_IN_A_ROW) {
      // Most likely a login or usage limit problem, which would fail every other job too
      this.failuresInARow.delete(job.tool);
      const reason = `Not started, because ${AI_TOOL_LABELS[job.tool]} failed ${failures} times in a row. ${error}`;
      const waiting = this.sorted().filter((other) => other.state === 'waiting' && other.tool === job.tool);
      failed.push(...waiting.map((other) => ({ ...other, state: 'failed' as const, error: reason, finishedAt })));
    }
    this.batch.failed += failed.length;
    void this.change(failed);
    void this.change([], this.findExpired());
  }

  private findExpired(): string[] {
    const oldest = Date.now() - KEEP_FINISHED_MS;
    return [...this.jobs.values()]
      .filter((job) => !isActive(job))
      .sort((a, b) => Date.parse(b.finishedAt ?? '') - Date.parse(a.finishedAt ?? ''))
      .filter((job, index) => index >= MAX_FINISHED_JOBS || Date.parse(job.finishedAt ?? '') < oldest)
      .map((job) => job.id);
  }
}
