import type { AiRunRef, AiToolId, ItemRef, PullRequest, ReviewJob, ReviewResult } from '@cabin/shared';
import { itemKey } from './inbox';
import { latestJobs } from './review-jobs';

// Repeats the labels of @cabin/shared, because the UI imports only types from that package.
export const TOOL_LABELS: Record<AiToolId, string> = {
  antigravity: 'Antigravity',
  codex: 'Codex',
  claude: 'Claude',
};
export const TOOL_IDS = Object.keys(TOOL_LABELS) as AiToolId[];

/** What each tool can reach while it reads text written by contributors. */
export const TOOL_ACCESS: Record<AiToolId, string> = {
  claude: 'Runs without tools: it sees only the text Cabin sends and cannot open files or run commands.',
  codex:
    'Runs in its own read-only sandbox with commands, web access and connected apps switched off. It may still be able to read files on this Mac.',
  antigravity: 'Runs in its own read-only sandbox in plan mode. It may still be able to read files on this Mac.',
};

/** Suggestion of a tool, as part of a sentence. */
export const RECOMMENDATION_LABELS: Record<ReviewResult['estimatedApprovalRecommendation'], string> = {
  approve: 'approve',
  request_changes: 'request changes',
  comment: 'comment only',
  needs_manual_review: 'review by hand',
};

/** The reviews of one pull request by one tool. */
export interface AiRun {
  /** The newest job that was not cancelled. */
  job: ReviewJob;
  /** The newest job with a result. A later run that fails or is still going keeps it. */
  reviewed: ReviewJob | null;
}
export type AiRuns = Partial<Record<AiToolId, AiRun>>;

export type AiView = AiToolId | 'compare';
export interface ToolReview {
  tool: AiToolId;
  result: ReviewResult;
}

export type PullRef = Omit<AiRunRef, 'tool'>;

export const pullRef = (pr: Pick<PullRequest, 'repoOwner' | 'repoName' | 'prNumber'>): PullRef => ({
  owner: pr.repoOwner,
  repo: pr.repoName,
  prNumber: pr.prNumber,
});

export const itemRef = ({ owner, repo, prNumber }: PullRef): ItemRef => ({ owner, repo, number: prNumber });

export const pullKey = ({ owner, repo, prNumber }: PullRef): string => `${owner}/${repo}/${prNumber}`.toLowerCase();

export const isSameRun = (a: AiRunRef, b: AiRunRef): boolean => a.tool === b.tool && pullKey(a) === pullKey(b);

export const runsFor = (jobs: ReviewJob[], ref: ItemRef): AiRuns => {
  const key = itemKey(ref);
  const own = jobs.filter((job) => itemKey(job.ref) === key && job.state !== 'cancelled');
  const reviewed = latestJobs(own.filter((job) => job.result));
  return Object.fromEntries(
    latestJobs(own).map((job) => [job.tool, { job, reviewed: reviewed.find(({ tool }) => tool === job.tool) ?? null }])
  );
};

export const finishedReviews = (runs: AiRuns): ToolReview[] =>
  TOOL_IDS.flatMap((tool) => {
    const result = runs[tool]?.reviewed?.result;
    return result ? [{ tool, result }] : [];
  });

/** The chosen view while it still has something to show, otherwise the default tool or the first one that ran. */
export const resolveView = (chosen: AiView | null, runs: AiRuns, defaultTool: AiToolId | null): AiView | null => {
  if (chosen === 'compare') {
    if (finishedReviews(runs).length > 1) return chosen;
  } else if (chosen && runs[chosen]) {
    return chosen;
  }
  if (defaultTool && runs[defaultTool]) return defaultTool;
  return TOOL_IDS.find((tool) => runs[tool]) ?? null;
};

/** The review stored with a decision. Compare has no result of its own, so it uses the default tool's. */
export const reviewForDecision = (
  view: AiView | null,
  runs: AiRuns,
  defaultTool: AiToolId | null
): ReviewResult | null => {
  const tool = view === 'compare' ? resolveView(null, runs, defaultTool) : view;
  const result = tool && tool !== 'compare' ? runs[tool]?.reviewed?.result : null;
  if (result) return result;
  return view === 'compare' ? finishedReviews(runs)[0]?.result ?? null : null;
};
