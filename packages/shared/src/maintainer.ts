import { z } from 'zod';
import type { CheckStatus } from './index';

// ---------------------------------------------------------------------------
// Common references
// ---------------------------------------------------------------------------

export const RepoRefSchema = z.object({
  owner: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/),
  repo: z.string().regex(/^(?!\.{1,2}$)(?!-)[A-Za-z0-9._-]{1,100}$/),
});
export type RepoRef = z.infer<typeof RepoRefSchema>;

export const ItemRefSchema = RepoRefSchema.extend({ number: z.number().int().positive() });
export type ItemRef = z.infer<typeof ItemRefSchema>;

/** Pins an action to the commit the maintainer saw, so a later push cannot slip in. */
export const PinnedPullRefSchema = ItemRefSchema.extend({
  expectedHeadSha: z.string().regex(/^[0-9a-f]{40}$/),
});
export type PinnedPullRef = z.infer<typeof PinnedPullRefSchema>;

export interface ActionResult {
  ref: ItemRef;
  ok: boolean;
  message: string;
}

// ---------------------------------------------------------------------------
// Inbox: pull requests on repositories the user owns, grouped by next action
// ---------------------------------------------------------------------------

export type NextAction =
  | 'approve_ci'
  | 'review'
  | 'merge'
  | 'waiting_on_ci'
  | 'waiting_on_contributor'
  | 'draft';

export interface InboxItem extends ItemRef {
  title: string;
  url: string;
  author: string;
  authorAvatarUrl?: string;
  authorIsBot: boolean;
  isFirstTimeContributor: boolean;
  isDraft: boolean;
  createdAt: string;
  updatedAt: string;
  labels: string[];
  assignees: string[];
  additions: number;
  deletions: number;
  changedFileCount: number;
  /** At most the first 100 paths; see filesTruncated. */
  files: string[];
  filesTruncated: boolean;
  /** Changed files that can affect CI, installs or releases. Review before approving CI. */
  sensitiveFiles: string[];
  headSha: string;
  baseRef: string;
  ciStatus: CheckStatus;
  /** Workflow runs for headSha which GitHub holds until a maintainer approves them. */
  runsAwaitingApproval: number[];
  mergeable: 'mergeable' | 'conflicting' | 'unknown';
  reviewDecision: 'approved' | 'changes_requested' | 'review_required' | 'none';
  closingIssues: number[];
  nextAction: NextAction;
  nextActionReason: string;
}

export interface SyncWarning {
  repository: string;
  message: string;
}

export interface InboxSnapshot {
  items: InboxItem[];
  fetchedAt: string | null;
  warnings: SyncWarning[];
}

export const MergeMethodSchema = z.enum(['squash', 'merge', 'rebase']);
export type MergeMethod = z.infer<typeof MergeMethodSchema>;

// ---------------------------------------------------------------------------
// Contributors and claims
// ---------------------------------------------------------------------------

export type ClaimState =
  | 'unassigned_request' // somebody asked in a comment, nobody is assigned
  | 'active' // assigned, with recent activity
  | 'inactive' // assigned, no activity for claimInactiveDays and no open PR
  | 'in_review'; // an open PR closes the issue

export interface ClaimRequest {
  login: string;
  commentUrl: string;
  requestedAt: string;
  excerpt: string;
}

export interface IssueClaim extends ItemRef {
  title: string;
  url: string;
  labels: string[];
  state: ClaimState;
  assignees: string[];
  /** Oldest first. */
  requests: ClaimRequest[];
  linkedPullRequests: number[];
  lastActivityAt: string;
}

export type OverlapKind = 'same_issue' | 'same_files';

export interface PullOverlap {
  owner: string;
  repo: string;
  kind: OverlapKind;
  pullRequests: [number, number];
  /** Issue numbers (as "#12") or file paths. */
  shared: string[];
}

export interface ContributorSummary {
  login: string;
  avatarUrl?: string;
  openPullRequests: ItemRef[];
  mergedCount: number;
  closedUnmergedCount: number;
  activeClaims: ItemRef[];
  firstSeenAt: string;
  lastActiveAt: string;
  /** Time from opening a PR to the first maintainer response; null without data. */
  medianFirstResponseHours: number | null;
  overClaimLimit: boolean;
}

export interface ContributorSnapshot {
  contributors: ContributorSummary[];
  claims: IssueClaim[];
  overlaps: PullOverlap[];
  fetchedAt: string | null;
  warnings: SyncWarning[];
}

export const ContributorPolicySchema = z.object({
  maxActiveClaims: z.number().int().min(1).max(20).default(2),
  claimInactiveDays: z.number().int().min(1).max(90).default(7),
});
export type ContributorPolicy = z.infer<typeof ContributorPolicySchema>;

export const AssignClaimSchema = ItemRefSchema.extend({
  login: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/),
  /** Required to go past maxActiveClaims. */
  overrideLimit: z.boolean().default(false),
});
export type AssignClaim = z.infer<typeof AssignClaimSchema>;

// ---------------------------------------------------------------------------
// Automation: rules only ever create proposals, a person approves each one
// ---------------------------------------------------------------------------

export const SavedReplySchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().trim().min(1).max(80),
  /** Supports {{author}}, {{number}}, {{title}}, {{repo}} and {{days}}. */
  body: z.string().trim().min(1).max(10_000),
});
export type SavedReply = z.infer<typeof SavedReplySchema>;

export const AutomationTriggerSchema = z.enum([
  'claim_inactive',
  'claim_requested',
  'pr_waiting_on_contributor',
  'pr_has_conflicts',
  'pr_missing_linked_issue',
]);
export type AutomationTrigger = z.infer<typeof AutomationTriggerSchema>;

export const AutomationRuleSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean(),
  trigger: AutomationTriggerSchema,
  /** Days without activity. Ignored by triggers that do not wait. */
  afterDays: z.number().int().min(0).max(90),
  action: z.discriminatedUnion('type', [
    z.object({ type: z.literal('comment'), replyId: z.string().min(1).max(64) }),
    z.object({ type: z.literal('add_label'), label: z.string().trim().min(1).max(50) }),
    z.object({ type: z.literal('assign_requester') }),
    z.object({ type: z.literal('unassign') }),
  ]),
  /** Empty means every owned repository. Entries are "owner/repo". */
  repositories: z.array(z.string().max(140)).max(100),
});
export type AutomationRule = z.infer<typeof AutomationRuleSchema>;

export type ProposalStatus = 'pending' | 'done' | 'dismissed' | 'failed';

export interface AutomationProposal {
  /** Stable for rule + item + activity, so a proposal is never raised twice. */
  id: string;
  ruleId: string;
  ruleName: string;
  target: ItemRef;
  targetTitle: string;
  targetUrl: string;
  /** Plain sentence: why this was proposed. */
  reason: string;
  /** Exactly what will be sent to GitHub. */
  effect:
    | { type: 'comment'; body: string }
    | { type: 'add_label'; label: string }
    | { type: 'assign'; login: string }
    | { type: 'unassign'; logins: string[] };
  status: ProposalStatus;
  error?: string;
  createdAt: string;
  decidedAt?: string;
}

export interface WeeklyReport {
  from: string;
  to: string;
  /** Empty means every owned repository. */
  repositories: string[];
  merged: { ref: ItemRef; title: string; author: string; mergedAt: string }[];
  openedCount: number;
  newContributors: string[];
  contributors: { login: string; merged: number; opened: number }[];
  markdown: string;
}
