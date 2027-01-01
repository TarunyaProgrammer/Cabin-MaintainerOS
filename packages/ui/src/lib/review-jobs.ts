import type { AiToolId, Finding, ItemRef, ReviewJob, ReviewJobState, ReviewResult } from '@cabin/shared';
import { itemKey, repositoryName } from './inbox';

// Repeats the limit of @cabin/shared, because the UI imports only types from that package.
export const MAX_JOBS_PER_BATCH = 25;

export const isActive = (job: Pick<ReviewJob, 'state'>): boolean =>
  job.state === 'waiting' || job.state === 'fetching' || job.state === 'reviewing' || job.state === 'writing';

/** High and medium findings. Low ones are only notes or open questions. */
export const problemCount = (result: ReviewResult): number =>
  result.highSeverityFindings.length + result.mediumSeverityFindings.length;

/** Results saved by older versions have no list. */
export const missingPoints = (result: ReviewResult): string[] => result.missing ?? [];

/** Everything that speaks against merging. */
const concernCount = (result: ReviewResult): number => problemCount(result) + missingPoints(result).length;

export type Verdict = 'problems' | 'judgement' | 'notes' | 'good';

/** "good" needs an empty list and a suggestion to approve. */
export const verdictOf = (result: ReviewResult): Verdict => {
  if (concernCount(result) > 0) return 'problems';
  if (result.lowSeverityFindings.length > 0) return 'notes';
  return result.estimatedApprovalRecommendation === 'approve' ? 'good' : 'judgement';
};

export const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** Low findings the tool could not settle, because it did not see all of the code. */
export const isUnsure = (finding: Finding): boolean => finding.severity === 'low' && finding.sure === false;

const VERDICT_TEXT: Record<Exclude<Verdict, 'problems' | 'notes'>, string> = {
  judgement: 'Needs your judgement',
  good: 'Looks good',
};

const problemsText = (result: ReviewResult): string => {
  const problems = problemCount(result);
  const missing = missingPoints(result).length;
  return [problems > 0 && plural(problems, 'problem'), missing > 0 && `${plural(missing, 'thing')} missing`]
    .filter(Boolean)
    .join(', ');
};

const notesText = (result: ReviewResult): string => {
  const unsure = result.lowSeverityFindings.filter(isUnsure).length;
  const notes = result.lowSeverityFindings.length - unsure;
  return [unsure > 0 && `${unsure} to check`, notes > 0 && plural(notes, 'minor note')].filter(Boolean).join(', ');
};

export const verdictText = (result: ReviewResult): string => {
  const verdict = verdictOf(result);
  if (verdict === 'notes') return result.lowSeverityFindings.some(isUnsure) ? notesText(result) : 'Minor notes only';
  if (verdict !== 'problems') return VERDICT_TEXT[verdict];
  return missingPoints(result).length > 0 ? problemsText(result) : `${problemsText(result)} found`;
};

/** With the number of notes and open questions, for the review page. */
export const fullVerdictText = (result: ReviewResult): string =>
  concernCount(result) > 0 && result.lowSeverityFindings.length > 0
    ? `${problemsText(result)}, ${notesText(result)}`
    : verdictText(result);

export const elapsedText = (startedAt: string | null, now: number): string => {
  const seconds = startedAt ? Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000)) : 0;
  const pad = (value: number) => String(value).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}:${pad(seconds % 60)}`
    : `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(seconds % 60)}`;
};

export const statusText = (job: ReviewJob, now: number): string => {
  switch (job.state) {
    case 'waiting':
      return 'Waiting';
    case 'fetching':
      return 'Getting changes';
    case 'reviewing':
      return `Reviewing, ${elapsedText(job.startedAt, now)}`;
    case 'writing':
      return 'Writing the comment';
    case 'ready':
      return job.result ? verdictText(job.result) : 'Finished';
    case 'failed':
      return job.error || 'The review failed';
    case 'cancelled':
      return 'Cancelled';
  }
};

/** The newest job of every pull request and tool. Of two with the same time, the later one in the list wins. */
export const latestJobs = (jobs: ReviewJob[]): ReviewJob[] => {
  const latest = new Map<string, ReviewJob>();
  for (const job of jobs) {
    const key = `${itemKey(job.ref)}/${job.tool}`;
    const other = latest.get(key);
    if (!other || Date.parse(job.queuedAt) >= Date.parse(other.queuedAt)) latest.set(key, job);
  }
  return jobs.filter((job) => latest.get(`${itemKey(job.ref)}/${job.tool}`) === job);
};

const RANK: Record<ReviewJobState, number> = { ready: 0, failed: 1, reviewing: 2, writing: 2, fetching: 2, waiting: 3, cancelled: 4 };

const since = (job: ReviewJob): number =>
  Date.parse((isActive(job) ? job.startedAt : job.finishedAt) ?? job.queuedAt);

/** What the panel lists: everything unfinished, and results the user has not opened or dismissed. Jobs arrive in queue order. */
export const trayJobs = (jobs: ReviewJob[]): ReviewJob[] =>
  latestJobs(jobs.filter((job) => job.state !== 'cancelled'))
    .filter((job) => isActive(job) || !job.seen)
    .sort((a, b) => RANK[a.state] - RANK[b.state] || (a.state === 'waiting' ? 0 : since(a) - since(b)));

const count = (jobs: ReviewJob[], ...states: ReviewJobState[]): number =>
  jobs.filter((job) => states.includes(job.state)).length;

export const traySummary = (jobs: ReviewJob[]): string =>
  (
    [
      [count(jobs, 'ready'), 'ready'],
      [count(jobs, 'failed'), 'failed'],
      [count(jobs, 'fetching', 'reviewing', 'writing'), 'reviewing'],
      [count(jobs, 'waiting'), 'waiting'],
    ] as const
  )
    .filter(([amount]) => amount > 0)
    .map(([amount, name]) => `${amount} ${name}`)
    .join(', ');

export const pillText = (jobs: ReviewJob[]): string =>
  (
    [
      [count(jobs, 'ready'), 'ready'],
      [count(jobs, 'failed'), 'failed'],
      [jobs.filter(isActive).length, 'to go'],
    ] as const
  )
    .filter(([amount]) => amount > 0)
    .map(([amount, name]) => `${amount} ${name}`)
    .join(' · ');

/** "#103", with the repository when the panel mixes several. */
export const jobLabel = (ref: ItemRef, withRepository: boolean): string =>
  `${withRepository ? `${ref.repo} ` : ''}#${ref.number}`;

export const mixesRepositories = (jobs: ReviewJob[]): boolean =>
  new Set(jobs.map((job) => repositoryName(job.ref).toLowerCase())).size > 1;

export const mixesTools = (jobs: ReviewJob[]): boolean => new Set(jobs.map((job) => job.tool)).size > 1;

/** One sentence for every job that finished between two updates. */
export const finishedAnnouncement = (previous: ReviewJob[], next: ReviewJob[]): string => {
  const running = new Set(previous.filter(isActive).map((job) => job.id));
  return next
    .filter((job) => running.has(job.id) && (job.state === 'ready' || job.state === 'failed'))
    .map((job) =>
      job.state === 'ready'
        ? `AI review of #${job.ref.number} is ready: ${job.result ? verdictText(job.result) : 'finished'}.`
        : `AI review of #${job.ref.number} failed.`
    )
    .join(' ');
};

export type RowReview =
  | { state: 'running' }
  | { state: 'ready'; text: string; outdated: boolean }
  | null;

const CONCERN: Record<Verdict, number> = { problems: 3, judgement: 2, notes: 1, good: 0 };

/** The short note in a list row. With several tools it shows the most critical one. */
export const rowReview = (jobs: ReviewJob[], ref: ItemRef, headSha?: string): RowReview => {
  const key = itemKey(ref);
  const latest = latestJobs(jobs.filter((job) => itemKey(job.ref) === key && job.state !== 'cancelled'));
  if (latest.some(isActive)) return { state: 'running' };
  const [worst] = latest
    .flatMap((job) => (job.state === 'ready' && job.result ? [{ job, result: job.result }] : []))
    .sort(
      (a, b) =>
        CONCERN[verdictOf(b.result)] - CONCERN[verdictOf(a.result)] || concernCount(b.result) - concernCount(a.result)
    );
  if (!worst) return null;
  return {
    state: 'ready',
    text: `AI: ${verdictOf(worst.result) === 'problems' ? problemsText(worst.result) : verdictText(worst.result).toLowerCase()}`,
    outdated: worst.job.outdated || (headSha !== undefined && worst.job.headSha !== null && worst.job.headSha !== headSha),
  };
};

/** False while this tool is on it or has already reviewed these commits. */
export const needsReview = (jobs: ReviewJob[], ref: ItemRef, tool: AiToolId, headSha: string): boolean => {
  const key = itemKey(ref);
  return !jobs.some(
    (job) =>
      job.tool === tool &&
      itemKey(job.ref) === key &&
      (isActive(job) || (job.state === 'ready' && !job.outdated && job.headSha === headSha))
  );
};

/** Also marks results that miss commits seen when the page was loaded. Jobs that started later know better. */
export const markOutdated = (jobs: ReviewJob[], headSha: string | null, loadedAt: number): ReviewJob[] =>
  jobs.map((job) =>
    headSha && job.headSha && job.headSha !== headSha && Date.parse(job.startedAt ?? '') < loadedAt
      ? { ...job, outdated: true }
      : job
  );

/** Sets one row, or every row from the anchor to it, to the opposite of the row's current state. */
export const toggleSelection = (
  keys: string[],
  selected: ReadonlySet<string>,
  target: string,
  anchor: string | null
): Set<string> => {
  const next = new Set(selected);
  const add = !selected.has(target);
  const to = keys.indexOf(target);
  const from = anchor === null ? -1 : keys.indexOf(anchor);
  const range = to < 0 || from < 0 ? [target] : keys.slice(Math.min(from, to), Math.max(from, to) + 1);
  for (const key of range) {
    if (add) next.add(key);
    else next.delete(key);
  }
  return next;
};

/** Ids of results that became ready while the app was open, oldest first, so a batch keeps its order. */
export const extendRound = (round: string[], jobs: ReviewJob[]): string[] => {
  const added = jobs
    .filter((job) => job.state === 'ready' && !job.seen && !round.includes(job.id))
    .sort((a, b) => since(a) - since(b))
    .map((job) => job.id);
  return added.length > 0 ? [...round, ...added] : round;
};

export interface RoundEntry {
  key: string;
  ref: ItemRef;
  title: string;
}

/** The pull requests of a round that still wait for a decision. */
export const roundEntries = (round: string[], decided: string[], jobs: ReviewJob[]): RoundEntry[] => {
  const byId = new Map(jobs.map((job) => [job.id, job]));
  const entries = new Map<string, RoundEntry>();
  for (const id of round) {
    const job = byId.get(id);
    if (!job || job.state !== 'ready' || decided.includes(id)) continue;
    const key = itemKey(job.ref);
    if (!entries.has(key)) entries.set(key, { key, ref: job.ref, title: job.title });
  }
  return [...entries.values()];
};
