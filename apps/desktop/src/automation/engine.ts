import { createHash } from 'crypto';
import type {
  AutomationProposal,
  AutomationRule,
  AutomationTrigger,
  ContributorSnapshot,
  InboxItem,
  InboxSnapshot,
  IssueClaim,
  ItemRef,
  SavedReply,
} from '@cabin/shared';
import { findTemplateError, quoteTitle, renderTemplate } from './templates';

const DAY_MS = 24 * 60 * 60 * 1000;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,99})$/;
const DELETED_ACCOUNTS = ['ghost', 'unknown'];

type ActionType = AutomationRule['action']['type'];

export const ACTIONS_BY_TRIGGER: Record<AutomationTrigger, ActionType[]> = {
  claim_inactive: ['comment', 'add_label', 'unassign'],
  claim_requested: ['comment', 'add_label', 'assign_requester'],
  pr_waiting_on_contributor: ['comment', 'add_label'],
  pr_has_conflicts: ['comment', 'add_label'],
  pr_missing_linked_issue: ['comment', 'add_label'],
};

export const WAITING_TRIGGERS: AutomationTrigger[] = ['claim_inactive', 'pr_waiting_on_contributor'];

/** What the rule saw, so that the executor can tell whether it is still true. */
export interface ProposalBasis {
  trigger: AutomationTrigger;
  /** When the snapshot was taken. */
  observedAt: string;
  activityAt: string;
  /** The people the proposal is about. */
  logins: string[];
  /** Everybody who was assigned, including the owner and bots. */
  assignees?: string[];
  headSha?: string;
  reviewDecision?: InboxItem['reviewDecision'];
  ciStatus?: InboxItem['ciStatus'];
}

export interface StoredProposal extends AutomationProposal {
  basis: ProposalBasis;
  /** Set before GitHub is called and removed afterwards. */
  sending?: boolean;
}

/** Decided proposals that were pruned are known by id only. */
export type KnownProposal = Pick<AutomationProposal, 'id'> & Partial<Pick<AutomationProposal, 'status' | 'createdAt'>>;

export const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Null when the rules can be saved. */
export function findRulesError(rules: AutomationRule[], replies: SavedReply[]): string | null {
  if (new Set(rules.map((rule) => rule.id)).size !== rules.length) return 'Two rules have the same id.';
  for (const rule of rules) {
    const { action, trigger } = rule;
    const fail = (message: string) => `Rule "${rule.name}": ${message}`;
    if (!ACTIONS_BY_TRIGGER[trigger].includes(action.type)) {
      return fail(
        action.type === 'unassign'
          ? 'unassigning only works for claims without activity.'
          : 'assigning only works when somebody asks for an issue.'
      );
    }
    if (WAITING_TRIGGERS.includes(trigger) && rule.afterDays < 1) return fail('wait for at least 1 day.');
    if (action.type === 'comment' && !replies.some((reply) => reply.id === action.replyId)) {
      return fail('its saved reply does not exist.');
    }
    const badRepository = rule.repositories.find((name) => !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/.test(name));
    if (badRepository !== undefined) return fail(`"${badRepository}" is not in the form owner/repository.`);
  }
  return null;
}

/** Null when the replies can be saved with these rules. */
export function findRepliesError(replies: SavedReply[], rules: AutomationRule[]): string | null {
  if (new Set(replies.map((reply) => reply.id)).size !== replies.length) return 'Two saved replies have the same id.';
  for (const reply of replies) {
    const error = findTemplateError(reply.body);
    if (error) return `Saved reply "${reply.title}": ${error}`;
  }
  for (const { name, action } of rules) {
    if (action.type === 'comment' && !replies.some((reply) => reply.id === action.replyId)) {
      return `The rule "${name}" uses this saved reply. Change or delete the rule first.`;
    }
  }
  return null;
}

interface Match {
  item: ItemRef & { title: string; url: string; labels: string[] };
  reason: string;
  /** Changes when something happens that may raise the proposal again. */
  activity: string;
  basis: ProposalBasis;
  assign?: string;
}

const isPerson = (login: string, owner: string): boolean =>
  LOGIN.test(login) && !DELETED_ACCOUNTS.includes(login.toLowerCase()) && !sameName(login, owner);

const mention = (logins: string[]): string => logins.map((login) => `@${login}`).join(', ');
const daysSince = (iso: string, now: Date): number =>
  Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / DAY_MS));
const inDays = (days: number): string => `${days} ${days === 1 ? 'day' : 'days'}`;

function matchClaim(rule: AutomationRule, claim: IssueClaim, contributors: ContributorSnapshot, now: Date): Match | null {
  const basis = { trigger: rule.trigger, observedAt: contributors.fetchedAt ?? now.toISOString() };

  if (rule.trigger === 'claim_inactive') {
    const logins = claim.assignees.filter((login) => isPerson(login, claim.owner));
    const days = daysSince(claim.lastActivityAt, now);
    if (claim.state !== 'inactive' || logins.length === 0 || days < rule.afterDays) return null;
    return {
      item: claim,
      reason: `${mention(logins)} ${logins.length === 1 ? 'is' : 'are'} assigned, but nothing has happened for ${inDays(days)}.`,
      activity: claim.lastActivityAt,
      basis: { ...basis, activityAt: claim.lastActivityAt, logins, assignees: claim.assignees },
    };
  }

  const request = claim.requests.find(({ login }) => isPerson(login, claim.owner));
  if (rule.trigger !== 'claim_requested' || claim.state !== 'unassigned_request' || !request) return null;
  const overLimit = contributors.contributors.some((c) => sameName(c.login, request.login) && c.overClaimLimit);
  if (overLimit && rule.action.type === 'assign_requester') return null;
  return {
    item: claim,
    reason:
      `@${request.login} was the first to ask for this issue, and nobody is assigned.` +
      (overLimit ? ' They already have as many issues as your limit allows.' : ''),
    activity: request.requestedAt,
    basis: { ...basis, activityAt: request.requestedAt, logins: [request.login] },
    assign: request.login,
  };
}

function matchPull(rule: AutomationRule, pull: InboxItem, inbox: InboxSnapshot, now: Date): Match | null {
  if (pull.authorIsBot || !isPerson(pull.author, pull.owner)) return null;
  const match = (reason: string, activity: string): Match => ({
    item: pull,
    reason,
    activity,
    basis: {
      trigger: rule.trigger,
      observedAt: inbox.fetchedAt ?? now.toISOString(),
      activityAt: pull.updatedAt,
      logins: [pull.author],
      headSha: pull.headSha,
      reviewDecision: pull.reviewDecision,
      ciStatus: pull.ciStatus,
    },
  });

  switch (rule.trigger) {
    case 'pr_waiting_on_contributor': {
      const days = daysSince(pull.updatedAt, now);
      if (pull.nextAction !== 'waiting_on_contributor' || days < rule.afterDays) return null;
      return match(`This pull request has waited for @${pull.author} for ${inDays(days)}.`, pull.updatedAt);
    }
    // These two depend on the commit: a comment, such as our own, must not raise them again
    case 'pr_has_conflicts':
      if (pull.mergeable !== 'conflicting') return null;
      return match(`This pull request by @${pull.author} has conflicts with ${pull.baseRef}.`, pull.headSha);
    case 'pr_missing_linked_issue':
      if (pull.isDraft || pull.closingIssues.length > 0) return null;
      return match(`This pull request by @${pull.author} does not say which issue it closes.`, pull.headSha);
    default:
      return null;
  }
}

function effectOf(rule: AutomationRule, match: Match, replies: SavedReply[], now: Date): AutomationProposal['effect'] | null {
  const { item, basis } = match;
  const { action } = rule;
  switch (action.type) {
    case 'comment': {
      const reply = replies.find(({ id }) => id === action.replyId);
      if (!reply) return null;
      const body = renderTemplate(reply.body, {
        author: mention(basis.logins),
        number: String(item.number),
        title: quoteTitle(item.title),
        repo: `${item.owner}/${item.repo}`,
        days: String(daysSince(basis.activityAt, now)),
      });
      return { type: 'comment', body };
    }
    case 'add_label':
      if (item.labels.some((label) => sameName(label, action.label))) return null;
      return { type: 'add_label', label: action.label };
    case 'assign_requester':
      return match.assign ? { type: 'assign', login: match.assign } : null;
    case 'unassign':
      return basis.trigger === 'claim_inactive' ? { type: 'unassign', logins: basis.logins } : null;
  }
}

function proposalId(ruleId: string, item: ItemRef, effect: AutomationProposal['effect'], activity: string): string {
  // The comment text is left out: rewording a reply must not raise decided proposals again
  const change = effect.type === 'comment' ? null : { ...effect };
  const target = `${item.owner}/${item.repo}#${item.number}`.toLowerCase();
  return createHash('sha256')
    .update(JSON.stringify([ruleId, target, effect.type, change, activity]))
    .digest('hex')
    .slice(0, 32);
}

/**
 * Every proposal that holds right now, except those the user already decided. Pending ones are
 * returned again with their original creation time. This only describes changes, it sends nothing.
 */
export function evaluateRules(
  rules: AutomationRule[],
  replies: SavedReply[],
  inbox: InboxSnapshot | null,
  contributors: ContributorSnapshot | null,
  existing: readonly KnownProposal[],
  now: Date
): StoredProposal[] {
  const known = new Map(existing.map((proposal) => [proposal.id, proposal]));
  const proposals = new Map<string, StoredProposal>();

  for (const rule of rules) {
    if (!rule.enabled) continue;
    const matches = rule.trigger.startsWith('claim_')
      ? (contributors?.claims ?? []).map((claim) => matchClaim(rule, claim, contributors!, now))
      : (inbox?.items ?? []).map((pull) => matchPull(rule, pull, inbox!, now));

    for (const match of matches) {
      if (!match) continue;
      const { owner, repo, number, title, url } = match.item;
      if (rule.repositories.length > 0 && !rule.repositories.some((name) => sameName(name, `${owner}/${repo}`))) continue;
      const effect = effectOf(rule, match, replies, now);
      if (!effect) continue;

      const id = proposalId(rule.id, match.item, effect, match.activity);
      const previous = known.get(id);
      if (previous && previous.status !== 'pending') continue;
      proposals.set(id, {
        id,
        ruleId: rule.id,
        ruleName: rule.name,
        target: { owner, repo, number },
        targetTitle: title,
        targetUrl: url,
        reason: match.reason,
        effect,
        status: 'pending',
        createdAt: previous?.createdAt ?? now.toISOString(),
        basis: match.basis,
      });
    }
  }
  return [...proposals.values()];
}
