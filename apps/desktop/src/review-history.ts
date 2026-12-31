import { CabinDatabase } from '@cabin/database';
import { ApprovalDecision, ReviewResult } from '@cabin/shared';

type HistoryDatabase = Pick<
  CabinDatabase,
  'getCachedPullRequests' | 'getReviewSessions' | 'saveReviewSession' | 'updateCachedPullRequestStatus'
>;

export interface LocalReviewState {
  reviewStatus: ApprovalDecision;
  pastDecisions: ApprovalDecision[];
}

/** What Cabin has recorded for a PR: its cached status, or else the latest decision in history. */
export async function getLocalReviewState(
  db: HistoryDatabase,
  owner: string,
  repo: string,
  prNumber: number
): Promise<LocalReviewState> {
  const isSamePr = (item: { prNumber: number; repoOwner: string; repoName: string }) =>
    item.prNumber === prNumber && item.repoOwner === owner && item.repoName === repo;

  const cached = (await db.getCachedPullRequests()).find(isSamePr);
  const sessions = (await db.getReviewSessions()).filter(isSamePr);
  const pastDecisions = [...new Set(sessions.map((session) => session.decision))];
  const cachedStatus = cached?.reviewStatus || 'pending';

  return {
    reviewStatus: cachedStatus !== 'pending' ? cachedStatus : pastDecisions[0] || 'pending',
    pastDecisions,
  };
}

export interface DecisionRecord {
  owner: string;
  repo: string;
  prNumber: number;
  decision: Exclude<ApprovalDecision, 'pending'>;
  comment: string;
  reviewResult: ReviewResult | null;
}

/** Stores a decision in history and marks the cached PR with it. */
export async function recordDecision(db: HistoryDatabase, record: DecisionRecord): Promise<void> {
  const { owner, repo, prNumber, decision, comment, reviewResult } = record;
  const isLocal = decision === 'resolved_locally';

  await db.saveReviewSession({
    id: `${owner}-${repo}-${prNumber}-${isLocal ? 'local-' : ''}${Date.now()}`,
    prNumber,
    repositoryId: `${owner}/${repo}`,
    repoName: repo,
    repoOwner: owner,
    decision,
    reviewedAt: new Date().toISOString(),
    aiSummary: comment.substring(0, 200) || (isLocal ? 'Marked completed manually.' : ''),
    reviewResult,
    discussionSummary: {
      summary: isLocal ? 'Review resolved locally in Cabin.' : 'Review submitted via Cabin.',
      requestedChanges: decision === 'request_changes' ? [comment] : [],
      questions: [],
      pendingReplies: [],
      resolvedDiscussions: 0,
      openConversations: 0,
      reviewsList: [],
    },
    workerLogs: [],
  });
  await db.updateCachedPullRequestStatus(`${owner}/${repo}/${prNumber}`, decision);
}
