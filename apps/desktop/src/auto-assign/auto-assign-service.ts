import type { CabinDatabase } from '@cabin/database';
import { GitHubService, isAssignable, OpenIssues, repoKey, sameLogin } from '@cabin/github';
import { ActionResult, AutoAssignment, AutoAssignPreview, ItemRef, mayAutoAssign, RepoRules } from '@cabin/shared';
import type { ContributorService } from '../contributor-service';
import { KeyedLock } from '../keyed-lock';
import type { OpenIssuesReader } from '../open-issues';
import { decideAutoAssign, Decision, personKey, waitingId } from './decide';

const LOG_KEY = 'auto-assign-log';
const BLOCKED_KEY = 'auto-assign-blocked';
const MAX_ENTRIES = 200;
export const MAX_ASSIGNMENTS_PER_RUN = 10;
/** Every run that assigns somebody causes a refresh, which starts the next run. This keeps them apart. */
const PAUSE_MS = 5 * 60 * 1000;
const NO_ANSWER = 'GitHub did not confirm this. Check the issue on GitHub.';

type Client = GitHubService['client'];
type AssignDecision = Extract<Decision, { action: 'assign' }>;

export interface AutoAssignDependencies {
  db: Pick<CabinDatabase, 'getDocument' | 'saveDocument'>;
  openIssues: Pick<OpenIssuesReader, 'read'>;
  contributors: Pick<ContributorService, 'assignAutomatically' | 'refreshAfterAssigning' | 'unassign' | 'getPolicy'>;
  /** Null when no token is saved. */
  getClient(): Promise<Client | null>;
  getRules(): Promise<RepoRules>;
  onUpdated(entries: AutoAssignment[]): void;
  now?(): Date;
}

/** Waiting and failed entries stay longest: a dropped failure would be tried again. */
function limitEntries(entries: AutoAssignment[]): AutoAssignment[] {
  const rank = { failed: 0, needs_you: 1, assigned: 2, undone: 2 };
  const newestFirst = (a: AutoAssignment, b: AutoAssignment) => Date.parse(b.at) - Date.parse(a.at);
  return [...entries]
    .sort((a, b) => rank[a.status] - rank[b.status] || newestFirst(a, b))
    .slice(0, MAX_ENTRIES)
    .sort(newestFirst);
}

/** Assigns people without asking, only in repositories where the user switched it on. */
export class AutoAssignService {
  private log = new KeyedLock();
  private sending = new Set<string>();
  private running: Promise<void> | null = null;
  private again: { force: boolean } | null = null;
  private lastWriteAt = 0;
  private enabled: string[] = [];

  constructor(private deps: AutoAssignDependencies) {}

  async list(): Promise<AutoAssignment[]> {
    return this.visible(await this.readLog());
  }

  /** Never rejects. `force` skips the pause after the last run. */
  run(force: boolean = false): Promise<void> {
    if (this.running) {
      this.again = { force: force || !!this.again?.force };
      return this.running;
    }
    this.running = (async () => {
      for (let next: { force: boolean } | null = { force }; next; next = this.again) {
        this.again = null;
        await this.runOnce(next.force).catch((err) => console.error('[AutoAssign] Run failed:', err.message));
      }
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  rulesChanged({ autoAssign }: RepoRules): void {
    const before = this.enabled;
    this.enabled = autoAssign;
    const isNew = autoAssign.some((name) => !before.includes(name));
    if (isNew || before.length !== autoAssign.length) void this.run(isNew);
  }

  /** What would happen in these repositories now. Reads only. */
  async preview(repos: string[]): Promise<AutoAssignPreview> {
    const client = await this.deps.getClient();
    if (!client) throw new Error('No GitHub token is saved. Add one in Settings.');
    const [open, policy, rules, blocked, entries] = await Promise.all([
      this.deps.openIssues.read(client),
      this.deps.contributors.getPolicy(),
      this.deps.getRules(),
      this.readBlocked(),
      this.readLog(),
    ]);
    const handled = settledIds(entries);
    const isAsked = ({ ref }: Decision) => mayAutoAssign({ autoAssign: repos }, ref);
    const allowed = new Set<string>();
    let refused = 0;

    for (;;) {
      const decisions = decideAutoAssign({
        open,
        rules: { autoAssign: [...rules.autoAssign, ...repos] },
        policy,
        now: this.now(),
        handled,
        blocked,
      }).filter(isAsked);
      const assign = decisions.filter((d): d is AssignDecision => d.action === 'assign');
      // People who commented can always be assigned
      const unsure = assign.filter((d) => d.because === 'pull_request' && !allowed.has(d.key) && !hasCommented(open, d));
      if (unsure.length === 0) {
        return {
          assign: assign.map(({ ref, title, url, login }) => ({ ref, title, url, login })),
          needsYou: decisions.length - assign.length + refused,
          incomplete: open.repositories
            .filter((repository) => !repository.complete && mayAutoAssign({ autoAssign: repos }, repository))
            .map(({ owner, repo }) => `${owner}/${repo}`),
        };
      }
      for (const decision of unsure) {
        if (await isAssignable(client, decision.ref, decision.login)) allowed.add(decision.key);
        else {
          handled.add(decision.key);
          refused++;
        }
      }
    }
  }

  /** Takes an assignment back. The person is never assigned to that issue automatically again. */
  async undo(id: string): Promise<ActionResult> {
    const entry = (await this.list()).find((other) => other.id === id);
    if (!entry?.login || entry.status !== 'assigned') throw new Error('This assignment can no longer be undone.');
    const { ref, login } = entry;
    // First, so that no run can assign them again in between
    await this.log.run(BLOCKED_KEY, async () => {
      const blocked = await this.readBlocked();
      await this.deps.db.saveDocument(BLOCKED_KEY, [...blocked.add(personKey(ref, login))]);
    });
    const result = await this.deps.contributors.unassign(ref, login);
    if (result.ok) {
      console.log(`[AutoAssign] Unassigned @${login} from ${issueName(ref)}`);
      await this.change((entries) =>
        entries.map((other) =>
          other.id === id
            ? { ...other, status: 'undone', message: `You took this back. Cabin will not assign @${login} here again.` }
            : other
        )
      );
    }
    return result;
  }

  private async runOnce(force: boolean): Promise<void> {
    let rules = await this.deps.getRules();
    this.enabled = rules.autoAssign;
    if (rules.autoAssign.length === 0) {
      await this.change((entries) => entries.filter((entry) => entry.status !== 'needs_you'));
      return;
    }
    const client = await this.deps.getClient();
    if (!client) return;
    const open = await this.deps.openIssues.read(client);
    await this.change((entries) => entries.flatMap((entry) => checkFailed(entry, open)));

    const skipped = new Set<string>();
    const refused = new Map<string, AutoAssignment>();
    const added = new Map<string, number>();
    const decide = async () => {
      rules = await this.deps.getRules();
      const [policy, blocked, entries] = await Promise.all([
        this.deps.contributors.getPolicy(),
        this.readBlocked(),
        this.readLog(),
      ]);
      const handled = new Set([...settledIds(entries), ...skipped]);
      return decideAutoAssign({ open, rules, policy, now: this.now(), handled, blocked, added });
    };

    const mayStart = force || this.now().getTime() - this.lastWriteAt >= PAUSE_MS;
    let sent = 0;
    try {
      while (mayStart && sent < MAX_ASSIGNMENTS_PER_RUN) {
        const decision = (await decide()).find((d): d is AssignDecision => d.action === 'assign');
        if (!decision) break;
        skipped.add(decision.key);
        const { wasSent, counts, goOn, waiting } = await this.assign(decision);
        if (waiting) refused.set(waiting.id, waiting);
        if (wasSent) sent++;
        const login = decision.login.toLowerCase();
        if (counts) added.set(login, (added.get(login) ?? 0) + 1);
        if (!goOn) break;
      }
      const decisions = await decide();
      await this.change((entries) => this.withWaiting(entries, decisions, refused, open, rules));
    } finally {
      if (sent > 0) {
        this.lastWriteAt = this.now().getTime();
        this.deps.contributors.refreshAfterAssigning();
      }
    }
  }

  private async assign(decision: AssignDecision): Promise<{
    wasSent: boolean;
    /** The person has, or may have, one more issue now. */
    counts?: boolean;
    goOn: boolean;
    waiting?: AutoAssignment;
  }> {
    const { key, ref, login } = decision;
    const name = `@${login} to ${issueName(ref)}`;
    const entry = (status: AutoAssignment['status'], message: string): AutoAssignment =>
      this.toEntry(decision, key, status, message);
    const put = (next: AutoAssignment | null) =>
      this.change((entries) => [...(next ? [next] : []), ...entries.filter(({ id }) => id !== key)]);
    let wasSent = false;

    try {
      const { kind, message } = await this.deps.contributors.assignAutomatically(
        { ...ref, login, overrideLimit: false },
        {
          countAtLeast: decision.count,
          mayWrite: async () => {
            if (!mayAutoAssign(await this.deps.getRules(), ref)) return false;
            if ((await this.readBlocked()).has(personKey(ref, login))) return false;
            // Saved as failed before the call, so a restart in between never repeats it
            this.sending.add(key);
            await put(entry('failed', NO_ANSWER));
            wasSent = true;
            return true;
          },
        }
      );
      switch (kind) {
        case 'assigned':
          console.log(`[AutoAssign] Assigned ${name}`);
          this.sending.delete(key);
          await put(
            entry(
              'assigned',
              decision.because === 'asked'
                ? `Assigned @${login}, who asked for it first.`
                : `Assigned @${login}, whose pull request #${decision.pullNumber} closes this issue.`
            )
          );
          return { wasSent, counts: true, goOn: true };
        case 'refused':
        case 'unclear':
          console.error(`[AutoAssign] Could not assign ${name}: ${message}`);
          this.sending.delete(key);
          await put(entry('failed', kind === 'refused' ? `GitHub refused to assign @${login}: ${message}` : NO_ANSWER));
          return { wasSent, counts: kind === 'unclear', goOn: true };
        case 'not_assignable':
        case 'limit': {
          if (wasSent) await put(null);
          const waiting = this.toEntry(
            decision,
            waitingId(key, kind),
            'needs_you',
            kind === 'limit'
              ? message
              : `GitHub only lets people be assigned who commented on the issue. Ask @${login} to comment there.`
          );
          return { wasSent, goOn: true, waiting: kind === 'limit' ? { ...waiting, canAssign: 'over_limit' } : waiting };
        }
        default:
          if (wasSent) await put(null);
          console.log(`[AutoAssign] Did not assign ${name}: ${message}`);
          return { wasSent, goOn: kind !== 'not_sent' };
      }
    } finally {
      this.sending.delete(key);
    }
  }

  /** Replaces the waiting entries by the ones that apply now. Known ones keep their time. */
  private withWaiting(
    entries: AutoAssignment[],
    decisions: Decision[],
    refused: Map<string, AutoAssignment>,
    open: OpenIssues,
    rules: RepoRules
  ): AutoAssignment[] {
    const current = new Map(refused);
    // Refused before and not tried in this run
    const untried = new Set<string>();
    for (const decision of decisions) {
      if (decision.action === 'assign') {
        untried.add(waitingId(decision.key, 'not_assignable')).add(waitingId(decision.key, 'limit'));
        continue;
      }
      const entry = this.toEntry(decision, waitingId(decision.key, decision.reason), 'needs_you', decision.message);
      current.set(entry.id, { ...entry, ...(decision.canAssign && { canAssign: decision.canAssign }) });
    }
    const kept = entries.flatMap((entry) => {
      if (entry.status !== 'needs_you') return [entry];
      const now = current.get(entry.id);
      current.delete(entry.id);
      if (now) return [{ ...now, at: entry.at }];
      const isUnknown = mayAutoAssign(rules, entry.ref) && !wasRead(open, entry.ref);
      return isUnknown || untried.has(entry.id) ? [entry] : [];
    });
    return [...current.values(), ...kept];
  }

  private toEntry(decision: Decision, id: string, status: AutoAssignment['status'], message: string): AutoAssignment {
    const { ref, title, url, login, because, pullNumber } = decision;
    return { id, ref, title, url, login, status, because, ...(pullNumber && { pullNumber }), message, at: this.now().toISOString() };
  }

  private visible(entries: AutoAssignment[]): AutoAssignment[] {
    return entries.filter(({ id }) => !this.sending.has(id));
  }

  private async change(update: (entries: AutoAssignment[]) => AutoAssignment[]): Promise<void> {
    const entries = await this.log.run(LOG_KEY, async () => {
      const before = await this.readLog();
      const next = limitEntries(update(before));
      if (JSON.stringify(next) === JSON.stringify(before)) return null;
      await this.deps.db.saveDocument(LOG_KEY, next);
      return next;
    });
    if (entries) this.deps.onUpdated(this.visible(entries));
  }

  private async readLog(): Promise<AutoAssignment[]> {
    return (await this.deps.db.getDocument<AutoAssignment[]>(LOG_KEY)) ?? [];
  }

  private async readBlocked(): Promise<Set<string>> {
    return new Set((await this.deps.db.getDocument<string[]>(BLOCKED_KEY)) ?? []);
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }
}

const issueName = ({ owner, repo, number }: ItemRef) => `${owner}/${repo}#${number}`;

const settledIds = (entries: AutoAssignment[]) =>
  new Set(entries.filter((entry) => entry.status !== 'needs_you').map((entry) => entry.id));

const findIssue = (open: OpenIssues, ref: ItemRef) =>
  open.repositories
    .find((repository) => repoKey(repository) === repoKey(ref))
    ?.issues.find((issue) => issue.number === ref.number);

const hasCommented = (open: OpenIssues, { ref, login }: AssignDecision) =>
  !!findIssue(open, ref)?.comments.some((comment) => sameLogin(comment.login, login));

/** False when GitHub did not return the repository completely, so nothing is known about its issues. */
function wasRead(open: OpenIssues, ref: ItemRef): boolean {
  const part = open.repositories.find((repository) => repoKey(repository) === repoKey(ref));
  return part ? part.complete : open.listed.has(repoKey(ref)) || open.listComplete;
}

/** A failed assignment may have arrived after all, or no longer matter. It is never sent again. */
function checkFailed(entry: AutoAssignment, open: OpenIssues): AutoAssignment[] {
  if (entry.status !== 'failed' || !wasRead(open, entry.ref)) return [entry];
  const assignees = findIssue(open, entry.ref)?.assignees;
  if (!assignees) return [];
  if (assignees.length === 0) return [entry];
  if (!assignees.some((login) => sameLogin(login, entry.login ?? ''))) return [];
  return [{ ...entry, status: 'assigned', message: `Assigned @${entry.login}.` }];
}
