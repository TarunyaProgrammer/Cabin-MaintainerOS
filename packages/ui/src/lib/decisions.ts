import type { ApprovalDecision, ReviewSession } from '@cabin/shared';

// Older versions saved locally resolved PRs as 'approve'; only the id tells them apart.
// Anchored so that a repository called "my-local-app" does not match.
const LEGACY_LOCAL_ID = /-\d+-local-\d+$/;

export const sessionDecision = (session: Pick<ReviewSession, 'id' | 'decision'>): ApprovalDecision =>
  LEGACY_LOCAL_ID.test(session.id) ? 'resolved_locally' : session.decision;

export const countDecisions = (
  sessions: Pick<ReviewSession, 'id' | 'decision'>[]
): Record<ApprovalDecision, number> => {
  const counts: Record<ApprovalDecision, number> = {
    approve: 0,
    request_changes: 0,
    comment: 0,
    resolved_locally: 0,
    pending: 0,
  };
  for (const session of sessions) counts[sessionDecision(session)] += 1;
  return counts;
};
