import { z } from 'zod';
import { ClaimRequest, ItemRef, ItemRefSchema, RepoRefSchema, SyncWarning } from './maintainer';

/**
 * Where an issue stands, derived from GitHub data and never set by hand.
 * needs_you: someone asked for it, asked a question, or its assignee went quiet.
 */
export type IssueStage = 'needs_you' | 'free' | 'in_progress' | 'in_review';

export interface IssuePerson {
  login: string;
  avatarUrl?: string;
}

export interface IssueMilestone {
  number: number;
  title: string;
  dueOn: string | null;
}

export interface IssueItem extends ItemRef {
  title: string;
  url: string;
  author: IssuePerson;
  createdAt: string;
  updatedAt: string;
  labels: { name: string; color: string }[];
  /** From labels such as "priority: high". */
  priority: 'high' | 'medium' | 'low' | null;
  assignees: IssuePerson[];
  milestone: IssueMilestone | null;
  commentCount: number;
  linkedPullRequests: { number: number; title: string; url: string; isDraft: boolean }[];
  /** People who asked for it and are not assigned, oldest first. */
  requests: ClaimRequest[];
  /** The newest comment by somebody else asks something and no maintainer answered. */
  awaitingReply: boolean;
  /** Days without activity by the assignee. Null when nobody is assigned. */
  idleDays: number | null;
  stage: IssueStage;
  /** Plain sentence: why it is in this stage. */
  reason: string;
}

export interface IssueSnapshot {
  items: IssueItem[];
  fetchedAt: string | null;
  warnings: SyncWarning[];
}

export interface IssueComment {
  id: number;
  author: IssuePerson;
  isMaintainer: boolean;
  body: string;
  createdAt: string;
  url: string;
}

export interface IssueDetail {
  item: IssueItem;
  state: 'open' | 'closed';
  body: string;
  /** Oldest first, at most the newest 100. */
  comments: IssueComment[];
  commentsTruncated: boolean;
}

/** What can be picked for issues of one repository. */
export interface IssueOptions {
  labels: { name: string; color: string }[];
  milestones: IssueMilestone[];
  assignable: IssuePerson[];
}

const LoginSchema = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/);
const LabelNamesSchema = z.array(z.string().trim().min(1).max(50)).min(1).max(20);
const TitleSchema = z.string().trim().min(1).max(256);
const BodySchema = z.string().max(65_536);

export const MAX_ISSUES_PER_CHANGE = 50;

export const IssueChangeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('comment'), body: BodySchema.refine((body) => body.trim().length > 0, 'The comment is empty') }),
  z.object({ type: z.literal('add_labels'), labels: LabelNamesSchema }),
  z.object({ type: z.literal('remove_labels'), labels: LabelNamesSchema }),
  /** overrideLimit is needed to go past the claims allowed per person. */
  z.object({ type: z.literal('assign'), login: LoginSchema, overrideLimit: z.boolean().default(false) }),
  z.object({ type: z.literal('unassign'), login: LoginSchema }),
  z.object({ type: z.literal('set_milestone'), milestone: z.number().int().positive().nullable() }),
  z.object({ type: z.literal('close'), reason: z.enum(['completed', 'not_planned']) }),
  z.object({ type: z.literal('reopen') }),
  /** Refused when the issue changed since, so nobody's edit is overwritten. */
  z.object({ type: z.literal('edit'), title: TitleSchema, body: BodySchema, expectedUpdatedAt: z.string().max(40) }),
]);
export type IssueChange = z.infer<typeof IssueChangeSchema>;
/** Changes that may be applied to several issues at once. */
export const BULK_ISSUE_CHANGES: readonly IssueChange['type'][] = [
  'add_labels',
  'remove_labels',
  'assign',
  'unassign',
  'set_milestone',
  'close',
];

export const IssueRefsSchema = z.array(ItemRefSchema).min(1).max(MAX_ISSUES_PER_CHANGE);

export const NewIssueSchema = RepoRefSchema.extend({
  title: TitleSchema,
  body: BodySchema,
  labels: z.array(z.string().trim().min(1).max(50)).max(20),
  milestone: z.number().int().positive().nullable(),
});
export type NewIssue = z.infer<typeof NewIssueSchema>;

/** Suggested by the AI tool from a rough note. The user edits it before anything is created. */
export const IssueDraftSchema = z.object({
  title: TitleSchema,
  body: BodySchema,
  labels: z.array(z.string().max(50)).max(20),
});
export type IssueDraft = z.infer<typeof IssueDraftSchema>;
