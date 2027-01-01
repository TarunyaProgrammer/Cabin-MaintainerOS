import type { AppNotification, NotificationKind } from '@cabin/shared';
import { repoId } from './repos';

export const KIND_TEXT: Record<NotificationKind, string> = {
  new_pull_request: 'New pull request',
  ci_needs_approval: 'CI needs approval',
  ready_to_merge: 'Ready to merge',
  claim_requested: 'Issue requested',
  contributor_updated: 'Contributor pushed changes',
  new_comment: 'Comment',
  review_submitted: 'Review',
  review_comment: 'Review comment',
  new_issue: 'New issue',
  issue_closed: 'Issue closed',
  pull_request_merged: 'Pull request merged',
  pull_request_closed: 'Pull request closed',
};

/** The page of the exact comment or event within its repository, such as "/issues/12#issuecomment-1". */
export function pageOf({ ref, url }: AppNotification): string | null {
  const repository = `https://github.com/${repoId(ref)}`;
  return url?.startsWith(`${repository}/`) ? url.slice(repository.length) : null;
}

export interface ActivityGroup {
  /** "owner/repo", or null for what needs a reply, from any repository. */
  repository: string | null;
  items: AppNotification[];
}

/**
 * Unread news found since then: what needs a reply first, then by repository, the latest first.
 * It counts when Cabin found something, because an event can be older than the last use and still be new.
 */
export function groupActivity(notifications: AppNotification[], since: string): ActivityGroup[] {
  const start = Date.parse(since);
  const news = notifications
    .filter(({ read, foundAt, createdAt }) => !read && Date.parse(foundAt ?? createdAt) >= start)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const groups = new Map<string | null, AppNotification[]>();
  const needsReply = news.filter((notification) => notification.needsReply);
  if (needsReply.length > 0) groups.set(null, needsReply);
  for (const notification of news) {
    if (notification.needsReply) continue;
    const id = repoId(notification.ref);
    groups.set(id, [...(groups.get(id) ?? []), notification]);
  }
  return [...groups].map(([repository, items]) => ({ repository, items }));
}

/** "18:20" today, otherwise with the day. */
export function formatSince(since: string, now: number): string {
  const date = new Date(since);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (date.toDateString() === new Date(now).toDateString()) return time;
  const day = date.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  return `${day}, ${time}`;
}
