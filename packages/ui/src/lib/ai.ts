import type { AiRunRef, AiToolId, PullRequest, ReviewResult } from '@cabin/shared';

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

export interface AiRun {
  status: 'running' | 'done' | 'failed' | 'cancelled';
  startedAt: number;
  error: string | null;
  logs: string;
  /** Last good result. A later failed run keeps it. */
  result: ReviewResult | null;
  /** When the run that produced `result` started. */
  resultStartedAt: number | null;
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

export const pullKey = ({ owner, repo, prNumber }: PullRef): string => `${owner}/${repo}/${prNumber}`.toLowerCase();

export const isSameRun = (a: AiRunRef, b: AiRunRef): boolean => a.tool === b.tool && pullKey(a) === pullKey(b);

export const finishedReviews = (runs: AiRuns): ToolReview[] =>
  TOOL_IDS.flatMap((tool) => {
    const result = runs[tool]?.result;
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
  if (tool && tool !== 'compare' && runs[tool]?.result) return runs[tool].result;
  return view === 'compare' ? finishedReviews(runs)[0]?.result ?? null : null;
};

/** True when the pull request changed after the review started, so new commits may be missing from it. */
export const isOutdated = (run: AiRun, pr: Pick<PullRequest, 'lastUpdated'>): boolean =>
  run.resultStartedAt !== null && Date.parse(pr.lastUpdated) > run.resultStartedAt;
