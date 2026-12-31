import type { AutomationRule, SavedReply } from '@cabin/shared';

export const DEFAULT_REPLIES: SavedReply[] = [
  {
    id: 'claim-reminder',
    title: 'Claim reminder',
    body:
      'Hi {{author}}, are you still working on this issue? There has been no activity for {{days}} days.\n\n' +
      'If you need help, just ask here. If you no longer have time, that is fine too. Tell us, so that somebody else can take it.',
  },
  {
    id: 'assigned-welcome',
    title: 'Assigned welcome',
    body:
      'Hi {{author}}, thank you for offering to help! This issue is yours.\n\n' +
      'Please write `Closes #{{number}}` in the description of your pull request. If you have questions, ask them here.',
  },
  {
    id: 'needs-rebase',
    title: 'Needs a rebase',
    body:
      'Hi {{author}}, thank you for your work! This pull request now has conflicts with the target branch.\n\n' +
      'Please update your branch and resolve the conflicts. Then we can continue with the review.',
  },
  {
    id: 'link-an-issue',
    title: 'Please link an issue',
    body:
      'Hi {{author}}, thank you for the pull request! Which issue does it solve?\n\n' +
      'Please add a line such as `Closes #123` to the description. If there is no issue yet, tell us shortly why this change is needed.',
  },
  {
    id: 'waiting-for-changes',
    title: 'Waiting for your changes',
    body:
      'Hi {{author}}, this pull request has been waiting for your changes for {{days}} days.\n\n' +
      'Do you plan to continue? If something is unclear, ask here and we will help.',
  },
];

const rule = (
  id: string,
  name: string,
  trigger: AutomationRule['trigger'],
  afterDays: number,
  action: AutomationRule['action']
): AutomationRule => ({ id, name, enabled: false, trigger, afterDays, action, repositories: [] });

export const DEFAULT_RULES: AutomationRule[] = [
  rule('remind-inactive-claims', 'Remind people about quiet claims', 'claim_inactive', 7, {
    type: 'comment',
    replyId: 'claim-reminder',
  }),
  rule('assign-first-requester', 'Assign the first person who asks', 'claim_requested', 0, { type: 'assign_requester' }),
  rule('welcome-requester', 'Welcome the person who takes an issue', 'claim_requested', 0, {
    type: 'comment',
    replyId: 'assigned-welcome',
  }),
  rule('ask-for-rebase', 'Ask for a rebase', 'pr_has_conflicts', 0, { type: 'comment', replyId: 'needs-rebase' }),
  rule('ask-for-issue', 'Ask for a linked issue', 'pr_missing_linked_issue', 0, {
    type: 'comment',
    replyId: 'link-an-issue',
  }),
  rule('remind-waiting-authors', 'Remind authors about requested changes', 'pr_waiting_on_contributor', 7, {
    type: 'comment',
    replyId: 'waiting-for-changes',
  }),
];
