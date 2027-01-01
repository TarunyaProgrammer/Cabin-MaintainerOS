import { z } from 'zod';
import { ItemRef, ItemRefSchema, SyncWarning } from './maintainer';

// ---------------------------------------------------------------------------
// Workspace overview: owned repositories and their pull request history
// ---------------------------------------------------------------------------

export interface RepoOverview {
  owner: string;
  repo: string;
  description: string;
  url: string;
  isPrivate: boolean;
  isFork: boolean;
  language: string | null;
  stars: number;
  forks: number;
  openIssues: number;
  closedIssues: number;
  openPullRequests: number;
  pushedAt: string;
}

/** One pull request of the last 365 days, or an older one that is still open. */
export interface PullHistoryItem extends ItemRef {
  title: string;
  url: string;
  author: string;
  authorAvatarUrl?: string;
  authorIsBot: boolean;
  createdAt: string;
  /** Null while open. */
  closedAt: string | null;
  mergedAt: string | null;
}

export interface WorkspaceOverview {
  viewer: { login: string; name: string | null; avatarUrl: string } | null;
  repositories: RepoOverview[];
  /** Newest first. */
  pullHistory: PullHistoryItem[];
  /** True when GitHub's limits cut the history short. */
  historyTruncated: boolean;
  fetchedAt: string | null;
  warnings: SyncWarning[];
}

// ---------------------------------------------------------------------------
// Local preferences. Nothing below is sent to GitHub.
// ---------------------------------------------------------------------------

const RepoIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/);

export const NotificationKindSchema = z.enum([
  'new_pull_request',
  'ci_needs_approval',
  'ready_to_merge',
  'claim_requested',
  'contributor_updated',
  'new_comment',
  'review_submitted',
  'review_comment',
  'new_issue',
  'issue_closed',
  'pull_request_merged',
  'pull_request_closed',
]);
export type NotificationKind = z.infer<typeof NotificationKindSchema>;

/** What can raise a desktop notification: a kind, or any comment or review that waits for an answer. */
export const DesktopTriggerSchema = z.enum([...NotificationKindSchema.options, 'needs_reply']);
export type DesktopTrigger = z.infer<typeof DesktopTriggerSchema>;

export const SavedViewSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(60),
  repository: z.string().max(140).nullable(),
  text: z.string().max(200),
  hideBots: z.boolean(),
});
export type SavedView = z.infer<typeof SavedViewSchema>;

export const WorkspacePrefsSchema = z.object({
  starredRepos: z.array(RepoIdSchema).max(500).default([]),
  /** Manual order. Repositories that are not listed follow, most recently pushed first. */
  repoOrder: z.array(RepoIdSchema).max(1000).default([]),
  hiddenRepos: z.array(RepoIdSchema).max(1000).default([]),
  savedViews: z.array(SavedViewSchema).max(50).default([]),
  /** Kinds that raise a desktop notification. All kinds are always listed in the app. */
  desktopNotifications: z.array(DesktopTriggerSchema).default(['new_pull_request', 'claim_requested', 'needs_reply']),
  /** Local hours, e.g. 22 to 8. Null means never quiet. */
  quietHours: z
    .object({ from: z.number().int().min(0).max(23), to: z.number().int().min(0).max(23) })
    .nullable()
    .default(null),
});
export type WorkspacePrefs = z.infer<typeof WorkspacePrefsSchema>;

export const SnoozeSchema = ItemRefSchema.extend({
  until: z.iso.datetime(),
});
/** A snoozed item leaves the inbox until the time passes or its head commit changes. */
export type Snooze = z.infer<typeof SnoozeSchema> & { headSha: string | null };

/** Private notes. The key is "owner/repo#12" for an item or "@login" for a person. */
export const NoteSchema = z.object({
  key: z.string().min(2).max(200),
  body: z.string().max(5_000),
});
export type Note = z.infer<typeof NoteSchema> & { updatedAt: string };

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  ref: ItemRef;
  createdAt: string;
  read: boolean;
  // Notifications stored by older versions have none of the fields below
  itemType?: 'issue' | 'pull_request';
  actor?: string;
  /** The exact comment, review or event on GitHub. */
  url?: string;
  /** What the person wrote, as plain text. Untrusted. */
  excerpt?: string;
  /** They asked something and the user has not answered yet. */
  needsReply?: boolean;
  /** When Cabin learned of it, if that differs from `createdAt`. */
  foundAt?: string;
}

/** One thing that somebody else did in an owned repository. */
export interface ActivityEvent {
  /** Unique for the kind, and the same each time it is read. */
  key: string;
  kind: NotificationKind;
  ref: ItemRef;
  itemType: 'issue' | 'pull_request';
  itemTitle: string;
  actor: string;
  url: string;
  excerpt: string;
  needsReply: boolean;
  at: string;
}

export interface ActivityStatus {
  /** When Cabin was last used before this start. Stays the same until Cabin is closed. */
  awaySince: string;
  /** The last successful check since this start. */
  checkedAt: string | null;
  checking: boolean;
  error: string | null;
  warnings: SyncWarning[];
}
