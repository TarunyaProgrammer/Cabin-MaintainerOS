import type { ItemRef } from '@cabin/shared';

export interface PullRequestRef {
  owner: string;
  repo: string;
  prNumber: number;
}

export const reviewPath = (owner: string, repo: string, prNumber: number): string =>
  `/review/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${prNumber}`;

export const parseReviewParams = (params: {
  owner?: string;
  repo?: string;
  prNumber?: string;
}): PullRequestRef | null => {
  const { owner, repo, prNumber } = params;
  if (!owner || !repo || !prNumber || !/^[1-9]\d{0,9}$/.test(prNumber)) return null;
  return { owner, repo, prNumber: Number(prNumber) };
};

export const issuePath = ({ owner, repo, number }: ItemRef): string =>
  `/issues/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}`;

export const parseIssueParams = (params: { owner?: string; repo?: string; number?: string }): ItemRef | null => {
  const ref = parseReviewParams({ owner: params.owner, repo: params.repo, prNumber: params.number });
  return ref && { owner: ref.owner, repo: ref.repo, number: ref.prNumber };
};

/** GitHub owner and repository names are case-insensitive. */
export const isSamePullRequest = (
  item: { repoOwner: string; repoName: string; prNumber: number },
  ref: PullRequestRef
): boolean =>
  item.prNumber === ref.prNumber &&
  item.repoOwner.toLowerCase() === ref.owner.toLowerCase() &&
  item.repoName.toLowerCase() === ref.repo.toLowerCase();

const INBOX_PATH = '/inbox';
const BACK_PATHS: readonly unknown[] = [
  INBOX_PATH,
  '/dashboard',
  '/history',
  '/queue',
  '/contributors',
  '/repos',
  '/automation',
  '/settings',
];

/** Router state for links to a review, so the review page can lead back to where it was opened. */
export const fromInbox = { from: INBOX_PATH };
export const fromDashboard = { from: '/dashboard' };

export const reviewBackPath = (state: unknown): string => {
  const from = (state as { from?: unknown } | null)?.from;
  return BACK_PATHS.includes(from) ? (from as string) : '/queue';
};
