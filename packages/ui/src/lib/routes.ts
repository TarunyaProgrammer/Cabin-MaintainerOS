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

/** GitHub owner and repository names are case-insensitive. */
export const isSamePullRequest = (
  item: { repoOwner: string; repoName: string; prNumber: number },
  ref: PullRequestRef
): boolean =>
  item.prNumber === ref.prNumber &&
  item.repoOwner.toLowerCase() === ref.owner.toLowerCase() &&
  item.repoName.toLowerCase() === ref.repo.toLowerCase();

const INBOX_PATH = '/inbox';

/** Router state for links from the inbox, so the review page can lead back to it. */
export const fromInbox = { from: INBOX_PATH };

export const reviewBackPath = (state: unknown): string =>
  (state as { from?: unknown } | null)?.from === INBOX_PATH ? INBOX_PATH : '/queue';
