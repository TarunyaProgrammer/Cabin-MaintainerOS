import type { PullRequest } from '@cabin/shared';
import { conflictsDraft, SIGN_OFF_DRAFT } from '../../lib/draft';

export type ChoreKind = 'sign-off' | 'conflicts';

/** A request to the author that is offered only while it is needed. */
export interface Chore {
  kind: ChoreKind;
  label: string;
  asked: boolean;
  open: () => void;
}

const MEMORY: Record<ChoreKind, string> = { 'sign-off': 'cabin:dco-requested', conflicts: 'cabin:rebase-requested' };

export const rememberChore = (kind: ChoreKind, pullRequestId: string): void =>
  localStorage.setItem(`${MEMORY[kind]}:${pullRequestId}`, 'true');

export const choresFor = (pr: PullRequest, open: (kind: ChoreKind, draft: string) => void): Chore[] => {
  const chore = (kind: ChoreKind, label: string, draft: string): Chore => ({
    kind,
    label,
    asked: localStorage.getItem(`${MEMORY[kind]}:${pr.id}`) === 'true',
    open: () => open(kind, draft),
  });
  return [
    ...(pr.dcoStatus === 'failed' ? [chore('sign-off', 'Ask to sign off commits', SIGN_OFF_DRAFT)] : []),
    ...(pr.mergeConflictStatus === 'failed'
      ? [chore('conflicts', 'Ask to resolve conflicts', conflictsDraft(pr.targetBranch))]
      : []),
  ];
};
