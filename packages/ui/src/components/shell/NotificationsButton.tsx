import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell } from 'lucide-react';
import type { AppNotification, NotificationKind } from '@cabin/shared';
import { unreadCount, useNow, useOpenItem } from '../../hooks';
import { relativeAge } from '../../lib/inbox';
import { issuePath } from '../../lib/routes';
import { useWorkspaceStore } from '../../workspace-store';
import { Popover } from '../ui/Popover';

const KIND_TEXT: Record<NotificationKind, string> = {
  new_pull_request: 'New pull request',
  ci_needs_approval: 'CI needs approval',
  ready_to_merge: 'Ready to merge',
  claim_requested: 'Issue requested',
  contributor_updated: 'Contributor pushed changes',
};

export const NotificationsButton: React.FC = () => {
  const notifications = useWorkspaceStore((state) => state.notifications);
  const markRead = useWorkspaceStore((state) => state.markRead);
  const navigate = useNavigate();
  const openItem = useOpenItem();
  const now = useNow();
  const unread = unreadCount(notifications);

  const open = (notification: AppNotification) => {
    if (!notification.read) void markRead([notification.id]);
    if (notification.kind === 'claim_requested') {
      navigate(issuePath(notification.ref));
    } else {
      openItem(notification.ref);
    }
  };

  return (
    <Popover
      label="Notifications"
      kind="dialog"
      width={360}
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          className="ui-disc ui-focus relative h-12 w-12 transition-colors hover:bg-zinc-700"
        >
          <Bell className="h-[18px] w-[18px]" strokeWidth={1.4} aria-hidden />
          {unread > 0 && (
            <span aria-hidden className="absolute -right-0.5 -top-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full border border-ink bg-surface px-1 text-xs leading-none tabular-nums text-ink">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="flex items-center justify-between px-3 py-2">
            <h2 className="ui-section-title">Notifications</h2>
            {unread > 0 && (
              <button type="button" onClick={() => void markRead('all')} className="ui-focus rounded text-xs text-zinc-700 underline underline-offset-4 hover:text-zinc-900">
                Mark all read
              </button>
            )}
          </div>
          {notifications.length === 0 ? (
            <p className="px-3 pb-4 pt-1 text-zinc-600">
              New pull requests, workflow runs to approve and issue requests appear here.
            </p>
          ) : (
            <ul>
              {notifications.map((notification) => (
                <li key={notification.id}>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      open(notification);
                    }}
                    className="ui-menu-item !items-start"
                  >
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full border border-ink ${notification.read ? 'opacity-30' : 'bg-ink'}`}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 break-words text-zinc-900">
                        {!notification.read && <span className="sr-only">Unread: </span>}
                        <bdi>{notification.title}</bdi>
                      </span>
                      <span className="block truncate text-xs text-zinc-600">
                        {KIND_TEXT[notification.kind]}, {notification.ref.repo} #{notification.ref.number},{' '}
                        {relativeAge(notification.createdAt, now)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Popover>
  );
};
