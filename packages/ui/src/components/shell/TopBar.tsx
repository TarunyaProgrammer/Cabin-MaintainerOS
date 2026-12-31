import React from 'react';
import { useLocation } from 'react-router-dom';
import { RefreshCw, Search } from 'lucide-react';
import { refreshEverything, useNow } from '../../hooks';
import { useInboxStore } from '../../inbox-store';
import { useIssuesStore } from '../../issues-store';
import { relativeAge } from '../../lib/inbox';
import { useCabinStore } from '../../store';
import { useWorkspaceStore } from '../../workspace-store';
import { pageTitle } from './navigation';
import { NotificationsButton } from './NotificationsButton';

const STALE_AFTER = 2 * 3_600_000;

const SyncPill: React.FC<{ now: number }> = ({ now }) => {
  const inboxAt = useInboxStore((state) => state.snapshot?.fetchedAt);
  const workspaceAt = useWorkspaceStore((state) => state.overview?.fetchedAt);
  const issuesAt = useIssuesStore((state) => state.snapshot?.fetchedAt);
  const inboxError = useInboxStore((state) => state.refreshError);
  const workspaceError = useWorkspaceStore((state) => state.refreshError);
  const issuesError = useIssuesStore((state) => state.refreshError);
  const inboxWarnings = useInboxStore((state) => state.snapshot?.warnings);
  const workspaceWarnings = useWorkspaceStore((state) => state.overview?.warnings);
  const issuesWarnings = useIssuesStore((state) => state.snapshot?.warnings);
  const inboxBusy = useInboxStore((state) => state.refreshing);
  const workspaceBusy = useWorkspaceStore((state) => state.refreshing);
  const issuesBusy = useIssuesStore((state) => state.refreshing);

  const busy = inboxBusy || workspaceBusy || issuesBusy;
  const error = inboxError ?? issuesError ?? workspaceError;
  const times = [inboxAt, issuesAt, workspaceAt].flatMap((iso) => (iso ? [Date.parse(iso)] : []));
  const oldest = times.length > 0 ? Math.min(...times) : null;
  const age = oldest === null ? null : relativeAge(new Date(oldest).toISOString(), now);
  const warnings = [...(inboxWarnings ?? []), ...(issuesWarnings ?? []), ...(workspaceWarnings ?? [])];
  const notes = warnings.map((warning) => `${warning.repository}: ${warning.message}`).join('\n');
  const attention = !busy && (Boolean(error) || warnings.length > 0 || (oldest !== null && now - oldest > STALE_AFTER));
  const text = busy ? 'Syncing…' : error ? `Sync failed${age ? `, data from ${age}` : ''}` : age ? `Synced ${age}` : 'Not synced yet';

  // Good news stays in the tooltip; words appear only while something is happening or wrong.
  const showText = busy || attention;
  return (
    <button
      type="button"
      onClick={refreshEverything}
      aria-disabled={busy}
      title={error && !busy ? error : `${text}. Sync with GitHub now.${notes ? `\n\nIncomplete:\n${notes}` : ''}`}
      className={`ui-focus flex h-12 items-center gap-2.5 rounded-full bg-surface/90 text-zinc-900 transition-colors hover:bg-surface ${
        showText ? 'px-4' : 'w-12 justify-center'
      }`}
    >
      <RefreshCw className={`h-[18px] w-[18px] shrink-0 ${busy ? 'animate-spin' : ''}`} strokeWidth={1.4} aria-hidden />
      <span role="status" className={showText ? `whitespace-nowrap text-xs ${attention ? 'text-amber-700' : 'text-zinc-800'}` : 'sr-only'}>
        {text}
      </span>
    </button>
  );
};

export const TopBar: React.FC<{ onSearch: () => void }> = ({ onSearch }) => {
  const { pathname } = useLocation();
  const now = useNow(10_000);
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const title = pageTitle(pathname);

  return (
    <header className="drag flex shrink-0 items-start justify-between gap-6 pb-3 pl-6 pr-3 pt-4">
      {title ? (
        <h1 className="mt-3 truncate text-[40px] font-normal leading-[48px] tracking-[-0.025em] text-ink">{title}</h1>
      ) : (
        <span />
      )}
      <div className="flex shrink-0 items-center gap-3 xl:gap-4">
        <button
          type="button"
          onClick={onSearch}
          aria-haspopup="dialog"
          className="ui-focus group flex h-12 w-56 items-center gap-3 rounded-full bg-surface/90 pr-4 text-left text-zinc-700 xl:w-72"
        >
          <span className="ui-disc h-12 w-12 transition-colors group-hover:bg-zinc-700">
            <Search className="h-[18px] w-[18px]" strokeWidth={1.4} aria-hidden />
          </span>
          <span className="min-w-0 flex-1 truncate">Search or jump to…</span>
          <kbd className="ui-kbd hidden xl:inline-flex">⌘K</kbd>
        </button>
        {hasToken && <SyncPill now={now} />}
        <NotificationsButton />
      </div>
    </header>
  );
};
