import type { AutomationProposal, AutomationRule, AutomationTrigger, SavedReply } from '@cabin/shared';

// The renderer cannot load main-process modules, so this mirrors apps/desktop/src/automation.
// packages/ui/test/automation.test.ts fails when the two differ.
export const PLACEHOLDERS = ['author', 'number', 'title', 'repo', 'days'] as const;

type ActionType = AutomationRule['action']['type'];

export const ACTIONS_BY_TRIGGER: Record<AutomationTrigger, ActionType[]> = {
  claim_inactive: ['comment', 'add_label', 'unassign'],
  claim_requested: ['comment', 'add_label', 'assign_requester'],
  pr_waiting_on_contributor: ['comment', 'add_label'],
  pr_has_conflicts: ['comment', 'add_label'],
  pr_missing_linked_issue: ['comment', 'add_label'],
};

export const WAITING_TRIGGERS: AutomationTrigger[] = ['claim_inactive', 'pr_waiting_on_contributor'];

export const PLACEHOLDER_HELP: Record<(typeof PLACEHOLDERS)[number], string> = {
  author: 'the person, as a mention',
  number: 'issue or pull request number',
  title: 'its title, shown as code',
  repo: 'owner/repository',
  days: 'days without activity',
};

const SAMPLE = { author: '@octocat', number: '42', title: '`Fix the login page`', repo: 'octocat/hello-world', days: '8' };

export const previewReply = (body: string): string =>
  body.replace(/\{\{([^{}]*)\}\}/g, (match, name: string) => {
    const key = name.trim() as keyof typeof SAMPLE;
    return PLACEHOLDERS.includes(key) ? SAMPLE[key] : match;
  });

export const TRIGGER_LABELS: Record<AutomationTrigger, string> = {
  claim_inactive: 'An assigned issue goes quiet',
  claim_requested: 'Somebody asks for an issue',
  pr_waiting_on_contributor: 'A pull request waits for its author',
  pr_has_conflicts: 'A pull request has conflicts',
  pr_missing_linked_issue: 'A pull request links no issue',
};

export const ACTION_LABELS: Record<ActionType, string> = {
  comment: 'Post a saved reply',
  add_label: 'Add a label',
  assign_requester: 'Assign the first person who asked',
  unassign: 'Unassign the person',
};

const inDays = (days: number): string => `${days} ${days === 1 ? 'day' : 'days'}`;

const CONDITIONS: Record<AutomationTrigger, (days: number) => string> = {
  claim_inactive: (days) => `an assigned issue has no activity for ${inDays(days)}`,
  claim_requested: () => 'somebody asks for an issue that nobody has',
  pr_waiting_on_contributor: (days) => `a pull request waits for its author for ${inDays(days)}`,
  pr_has_conflicts: () => 'a pull request has conflicts',
  pr_missing_linked_issue: () => 'a pull request does not say which issue it closes',
};

export const describeRule = (rule: AutomationRule, replies: SavedReply[]): string => {
  const { action, repositories } = rule;
  const actions: Record<ActionType, () => string> = {
    comment: () => {
      const reply = replies.find(({ id }) => action.type === 'comment' && id === action.replyId);
      return `to post “${reply?.title ?? 'a missing reply'}”`;
    },
    add_label: () => `to add the label “${action.type === 'add_label' ? action.label : ''}”`,
    assign_requester: () => 'to assign the first person who asked',
    unassign: () => 'to unassign that person',
  };
  const where = repositories.length > 0 ? `in ${repositories.join(', ')}` : 'in all your repositories';
  return `When ${CONDITIONS[rule.trigger](rule.afterDays)}, propose ${actions[action.type]()}, ${where}.`;
};

export const approveLabel = ({ effect }: AutomationProposal): string => {
  const people = (logins: string[]) => logins.map((login) => `@${login}`).join(', ');
  switch (effect.type) {
    case 'comment':
      return 'Send comment';
    case 'add_label':
      return 'Add label';
    case 'assign':
      return `Assign ${people([effect.login])}`;
    case 'unassign':
      return `Unassign ${people(effect.logins)}`;
  }
};

export const isWaitingForDecision = ({ status }: AutomationProposal): boolean =>
  status === 'pending' || status === 'failed';

/** Local calendar day as YYYY-MM-DD. */
export const localDay = (date: Date, offset = 0): string => {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
};
