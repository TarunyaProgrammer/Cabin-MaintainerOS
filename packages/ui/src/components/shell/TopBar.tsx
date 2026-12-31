import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Clock, Mail, RefreshCw, Search } from 'lucide-react';
import { refreshEverything, useInboxItems, useNow } from '../../hooks';
import { useInboxStore } from '../../inbox-store';
import { relativeAge } from '../../lib/inbox';
import { useCabinStore } from '../../store';
import { useWorkspaceStore } from '../../workspace-store';
import { pageTitle } from './navigation';
import { NotificationsButton } from './NotificationsButton';

const STALE_AFTER = 2 * 3_600_000;

const SyncPill: React.FC<{ now: number }> = ({ now }) => {
  const inboxAt = useInboxStore((state) => state.snapshot?.fetchedAt);
  const workspaceAt = useWorkspaceStore((state) => state.overview?.fetchedAt);
  const inboxError = useInboxStore((state) => state.refreshError);
  const workspaceError = useWorkspaceStore((state) => state.refreshError);
  const inboxWarnings = useInboxStore((state) => state.snapshot?.warnings);
  const workspaceWarnings = useWorkspaceStore((state) => state.overview?.warnings);
  const inboxBusy = useInboxStore((state) => state.refreshing);
  const workspaceBusy = useWorkspaceStore((state) => state.refreshing);

  const busy = inboxBusy || workspaceBusy;
  const error = inboxError ?? workspaceError;
  const times = [inboxAt, workspaceAt].flatMap((iso) => (iso ? [Date.parse(iso)] : []));
  const oldest = times.length > 0 ? Math.min(...times) : null;
  const age = oldest === null ? null : relativeAge(new Date(oldest).toISOString(), now);
  const warnings = [...(inboxWarnings ?? []), ...(workspaceWarnings ?? [])];
  const notes = warnings.map((warning) => `${warning.repository}: ${warning.message}`).join('\n');
  const attention = !busy && (Boolean(error) || warnings.length > 0 || (oldest !== null && now - oldest > STALE_AFTER));
  const text = busy ? 'Syncing…' : error ? `Sync failed${age ? `, data from ${age}` : ''}` : age ? `Synced ${age}` : 'Not synced yet';

  return (
    <button
      type="button"
      onClick={refreshEverything}
      aria-disabled={busy}
      title={error && !busy ? error : `Sync with GitHub now${notes ? `\n\nIncomplete:\n${notes}` : ''}`}
      className="ui-focus group flex h-12 items-center rounded-full bg-surface/90 pr-0 lg:pr-5"
    >
      <span className="ui-disc h-12 w-12 transition-colors group-hover:bg-zinc-700">
        <RefreshCw className={`h-[18px] w-[18px] ${busy ? 'animate-spin' : ''}`} strokeWidth={1.4} aria-hidden />
      </span>
      <span role="status" className={`sr-only whitespace-nowrap text-xs lg:not-sr-only lg:!pl-3 ${attention ? 'text-amber-700' : 'text-zinc-800'}`}>
        {text}
      </span>
    </button>
  );
};

const ClockPill: React.FC<{ now: number }> = ({ now }) => {
  const date = new Date(now);
  return (
    <div className="hidden h-12 items-center gap-2.5 whitespace-nowrap rounded-full bg-surface/90 px-5 text-xs text-zinc-800 wide:flex">
      <Clock className="h-[18px] w-[18px]" strokeWidth={1.4} aria-hidden />
      <time dateTime={date.toISOString()} className="leading-tight">
        <span className="block text-[14px] tabular-nums text-zinc-900">
          {date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
        <span className="block">{date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</span>
      </time>
    </div>
  );
};

export const TopBar: React.FC<{ onSearch: () => void }> = ({ onSearch }) => {
  const { pathname } = useLocation();
  const now = useNow(10_000);
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const { needsYou } = useInboxItems();
  const count = hasToken ? needsYou.length : 0;
  const title = pageTitle(pathname);

  return (
    <header className="drag flex shrink-0 items-start justify-between gap-6 pb-3 pl-6 pr-3 pt-4">
      {title ? (
        <h1 className="mt-3 truncate text-[40px] font-normal leading-[48px] tracking-[-0.025em] text-ink">{title}</h1>
      ) : (
        <span />
      )}
      <div className="flex shrink-0 items-center gap-3 xl:gap-4">
        {hasToken && <SyncPill now={now} />}
        <ClockPill now={now} />
        <button
          type="button"
          onClick={onSearch}
          aria-haspopup="dialog"
          className="ui-focus group flex h-12 w-48 items-center gap-3 rounded-full bg-surface/90 pr-4 text-left text-zinc-700 xl:w-72"
        >
          <span className="ui-disc h-12 w-12 transition-colors group-hover:bg-zinc-700">
            <Search className="h-[18px] w-[18px]" strokeWidth={1.4} aria-hidden />
          </span>
          <span className="min-w-0 flex-1 truncate">Search or jump to…</span>
          <kbd className="ui-kbd hidden xl:inline-flex">⌘K</kbd>
        </button>
        <NotificationsButton />
        <Link
          to="/inbox"
          aria-label={count > 0 ? `Inbox, ${count} need you` : 'Inbox'}
          className="ui-focus relative inline-flex h-12 w-12 items-center justify-center rounded-full bg-surface/90 text-zinc-900 transition-colors hover:bg-surface"
        >
          <Mail className="h-[18px] w-[18px]" strokeWidth={1.4} aria-hidden />
          {count > 0 && (
            <span aria-hidden className="ui-count absolute -right-2 -top-2 !h-6 min-w-[2rem] px-2">
              {count > 99 ? '99+' : count}
            </span>
          )}
        </Link>
      </div>
    </header>
  );
};
