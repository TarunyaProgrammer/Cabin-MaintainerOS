import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, KeyRound, RefreshCw, Search } from 'lucide-react';
import type { InboxItem, NextAction } from '@cabin/shared';
import { useCabinStore } from '../../store';
import { isSectionOpen, useInboxStore } from '../../inbox-store';
import {
  MAX_BATCH_MERGES,
  NO_FILTERS,
  countNeedsMaintainer,
  filterItems,
  groupItems,
  isBatchMergeable,
  itemKey,
  moveSelection,
  needsMaintainer,
  pinnedKey,
  relativeAge,
  repositoriesOf,
} from '../../lib/inbox';
import { ApproveCiDialog } from './ApproveCiDialog';
import { InboxRow } from './InboxRow';
import { MergeDialog } from './MergeDialog';
import { ResultMessage } from './ResultMessage';

const SECTION_TITLES: Record<NextAction, string> = {
  approve_ci: 'Approve CI',
  review: 'Review',
  merge: 'Merge',
  waiting_on_ci: 'Waiting on CI',
  waiting_on_contributor: 'Waiting on contributor',
  draft: 'Drafts',
};

/** Holds the items as they were shown, so an action is pinned to the commits the maintainer saw. */
type OpenDialog = { kind: 'approve'; item: InboxItem } | { kind: 'merge'; items: InboxItem[] };

const useNow = (): number => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
};

const isTextField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  target.matches('input:not([type=checkbox]), textarea, select, [contenteditable]');

const focusRow = (key: string) =>
  document.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`)?.focus();

const Notice: React.FC<{ icon: React.ElementType; title: string; detail: string; children?: React.ReactNode }> = ({
  icon: Icon,
  title,
  detail,
  children,
}) => (
  <div className="ui-panel mx-auto max-w-lg p-10 text-center space-y-3">
    <Icon className="mx-auto h-9 w-9 text-brandGreen" aria-hidden />
    <h2 className="text-base font-bold text-slate-900">{title}</h2>
    <p className="text-[13px] leading-relaxed text-slate-600 break-words select-text">{detail}</p>
    {children && <div className="pt-1">{children}</div>}
  </div>
);

export const Inbox: React.FC = () => {
  const navigate = useNavigate();
  const now = useNow();
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const settingsFailed = useCabinStore((state) => state.errorSource === 'settings');
  const [settingsReady, setSettingsReady] = useState(hasToken);
  const store = useInboxStore();
  const { snapshot, refreshing, refreshError, pending, results, filters, openSections, selectedKey } = store;

  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const focusAfterDialog = useRef<string | null>(null);
  const lastIndex = useRef(-1);

  useEffect(() => {
    void useCabinStore
      .getState()
      .loadSettings()
      .then(() => setSettingsReady(true));
  }, []);

  const connected = hasToken || settingsFailed;
  useEffect(() => {
    if (settingsReady && connected) void useInboxStore.getState().refresh();
  }, [settingsReady, connected]);

  const items = snapshot?.items ?? [];
  const sections = useMemo(() => groupItems(filterItems(items, filters)), [items, filters]);
  const visibleKeys = useMemo(
    () =>
      sections
        .filter((section) => isSectionOpen({ openSections }, section.action))
        .flatMap((section) => section.items.map(itemKey)),
    [sections, openSections]
  );
  const repositories = useMemo(() => repositoriesOf(items), [items]);
  const needsYou = countNeedsMaintainer(items);
  const filtered = Boolean(filters.repository || filters.search.trim() || filters.hideBots);
  // Rows can leave the list or move to a collapsed section; their messages must stay readable.
  const detachedResults = Object.entries(results).filter(([key]) => !visibleKeys.includes(key));

  useEffect(() => {
    const index = selectedKey ? visibleKeys.indexOf(selectedKey) : -1;
    if (index >= 0) {
      lastIndex.current = index;
    } else if (selectedKey && lastIndex.current >= 0 && document.activeElement === document.body) {
      const next = moveSelection(visibleKeys, selectedKey, 1, lastIndex.current);
      if (next) focusRow(next);
    }
  }, [visibleKeys, selectedKey]);

  useEffect(() => {
    if (dialog || !focusAfterDialog.current) return;
    focusRow(focusAfterDialog.current);
    focusAfterDialog.current = null;
  }, [dialog]);

  useEffect(() => {
    if (dialog || !connected) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTextField(event.target)) return;
      if (event.key === 'r' && !event.repeat) {
        void useInboxStore.getState().refresh(true);
      } else if (event.key === 'j' || event.key === 'k') {
        const next = moveSelection(
          visibleKeys,
          useInboxStore.getState().selectedKey,
          event.key === 'j' ? 1 : -1,
          lastIndex.current
        );
        if (next) focusRow(next);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dialog, connected, visibleKeys]);

  const closeAfterConfirm = (item: InboxItem) => {
    focusAfterDialog.current = itemKey(item);
    setDialog(null);
  };

  const isFinished = (key: string): boolean =>
    Boolean(results[key]?.ok) && results[key].snapshotAt === (snapshot?.fetchedAt ?? null);

  const row = (item: InboxItem, checkbox?: React.ComponentProps<typeof InboxRow>['checkbox']) => {
    const key = itemKey(item);
    return (
      <InboxRow
        key={key}
        item={item}
        rowKey={key}
        now={now}
        selected={key === selectedKey}
        tabbable={key === selectedKey || (key === visibleKeys[0] && !visibleKeys.includes(selectedKey ?? ''))}
        pending={pending[key]}
        result={results[key]}
        finished={isFinished(key)}
        checkbox={checkbox}
        onSelect={() => store.select(key)}
        onApprove={() => setDialog({ kind: 'approve', item })}
        onMerge={() => setDialog({ kind: 'merge', items: [item] })}
        onRerun={() => {
          focusRow(key);
          void store.rerunFailedChecks(item);
        }}
        onDismiss={() => {
          focusRow(key);
          store.dismissResults([key]);
        }}
      />
    );
  };

  const batchRows = (updates: InboxItem[]) => {
    const available = updates.filter((item) => !pending[itemKey(item)] && !isFinished(itemKey(item)));
    const chosen = available.filter((item) => checked.has(pinnedKey(item)));
    const selectable = available.slice(0, MAX_BATCH_MERGES);
    const allChosen = selectable.length > 0 && chosen.length >= selectable.length;
    const toggle = (item: InboxItem) => {
      const next = new Set(checked);
      if (!next.delete(pinnedKey(item))) next.add(pinnedKey(item));
      setChecked(next);
    };
    return (
      <>
        <li className="flex flex-wrap items-center gap-3 bg-brandGreenLight px-5 py-2.5">
          <label className="flex flex-1 items-center gap-3 text-[13px] font-semibold text-slate-900 cursor-pointer">
            <input
              type="checkbox"
              checked={allChosen}
              ref={(input) => {
                if (input) input.indeterminate = chosen.length > 0 && !allChosen;
              }}
              disabled={selectable.length === 0}
              onChange={() => setChecked(new Set(allChosen ? [] : selectable.map(pinnedKey)))}
              aria-label="Select all dependency updates"
              className="ui-focus h-4 w-4 shrink-0 accent-brandGreen"
            />
            {updates.length} dependency {updates.length === 1 ? 'update' : 'updates'} ready
          </label>
          {updates.length > MAX_BATCH_MERGES && (
            <span className="text-xs text-slate-700">Up to {MAX_BATCH_MERGES} at a time</span>
          )}
          <button
            type="button"
            disabled={chosen.length === 0}
            onClick={() => setDialog({ kind: 'merge', items: chosen })}
            className="ui-button-primary ui-focus !px-3.5 !py-2 disabled:bg-slate-200 disabled:text-slate-600 disabled:shadow-none"
          >
            {chosen.length === 0 ? 'Merge selected…' : `Merge ${chosen.length} selected…`}
          </button>
        </li>
        {updates.map((item) => {
          const isChecked = chosen.includes(item);
          return row(item, {
            checked: isChecked,
            disabled: !available.includes(item) || (!isChecked && chosen.length >= MAX_BATCH_MERGES),
            onChange: () => toggle(item),
          });
        })}
      </>
    );
  };

  const refreshButton = (label: string) => (
    <button
      type="button"
      onClick={() => void store.refresh(true)}
      aria-disabled={refreshing}
      className={`ui-button-secondary ui-focus inline-flex items-center gap-2 !px-4 !py-2 ${refreshing ? 'opacity-70' : ''}`}
    >
      <RefreshCw
        className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`}
        aria-hidden
      />
      {refreshing ? 'Refreshing…' : label}
    </button>
  );

  const content = () => {
    if (settingsReady && !connected) {
      return (
        <Notice
          icon={KeyRound}
          title="Connect GitHub to fill your inbox"
          detail="Add a GitHub token in Settings. Cabin then lists the open pull requests on every repository you own, sorted by what they need from you."
        >
          <button type="button" onClick={() => navigate('/settings')} className="ui-button-primary ui-focus">
            Open Settings
          </button>
        </Notice>
      );
    }

    if (!snapshot?.fetchedAt) {
      if (refreshError && !refreshing) {
        return (
          <Notice icon={AlertTriangle} title="Your pull requests could not be loaded" detail={refreshError}>
            {refreshButton('Try again')}
          </Notice>
        );
      }
      return (
        <div role="status" className="ui-panel divide-y divide-slate-100 overflow-hidden">
          <p className="px-5 py-3 text-xs text-slate-600">Loading the open pull requests of your repositories…</p>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="px-5 py-4 space-y-2 animate-pulse motion-reduce:animate-none" aria-hidden>
              <div className="h-3 w-2/3 rounded bg-slate-200" />
              <div className="h-3 w-1/3 rounded bg-slate-100" />
            </div>
          ))}
        </div>
      );
    }

    return (
      <>
        {needsYou === 0 && (
          <Notice
            icon={CheckCircle2}
            title="Nothing needs you right now"
            detail={
              items.length === 0
                ? 'There are no open pull requests on your repositories.'
                : 'Every open pull request is waiting on CI, on its contributor, or is still a draft.'
            }
          />
        )}

        {items.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[12rem] flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" aria-hidden />
              <input
                type="search"
                value={filters.search}
                onChange={(event) => store.setFilters({ search: event.target.value })}
                aria-label="Search pull requests"
                placeholder="Search title, author, label or #number"
                className="ui-input w-full !py-2 !pl-9 placeholder:text-slate-500"
              />
            </div>
            <select
              value={filters.repository}
              onChange={(event) => store.setFilters({ repository: event.target.value })}
              aria-label="Repository"
              className="ui-input max-w-[14rem] !py-2"
            >
              <option value="">All repositories</option>
              {filters.repository && !repositories.includes(filters.repository) && (
                <option value={filters.repository}>{filters.repository}</option>
              )}
              {repositories.map((repository) => (
                <option key={repository} value={repository}>
                  {repository}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={filters.hideBots}
                onChange={(event) => store.setFilters({ hideBots: event.target.checked })}
                className="ui-focus h-4 w-4 accent-brandGreen"
              />
              Hide bots
            </label>
          </div>
        )}

        {filtered && items.length > 0 && !sections.some((section) => needsMaintainer(section.action)) && needsYou > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-[13px] text-slate-700">
            <p>
              {sections.length === 0
                ? 'No pull requests match these filters.'
                : 'Nothing that needs you matches these filters.'}
            </p>
            <button
              type="button"
              onClick={() => store.setFilters(NO_FILTERS)}
              className="ui-focus rounded font-semibold text-brandGreen hover:underline"
            >
              Clear filters
            </button>
          </div>
        )}

        {sections.map(({ action, items: sectionItems }) => {
          const open = isSectionOpen({ openSections }, action);
          const batch = sectionItems.filter(isBatchMergeable);
          const Chevron = open ? ChevronDown : ChevronRight;
          return (
            <section key={action} aria-labelledby={`inbox-${action}`}>
              <h2 id={`inbox-${action}`} className="mb-2">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => store.toggleSection(action)}
                  className="ui-focus flex items-center gap-2 rounded-lg px-1 text-[13px] font-bold text-slate-900 hover:text-brandGreen"
                >
                  <Chevron className="h-4 w-4 text-slate-500" aria-hidden />
                  {SECTION_TITLES[action]}
                  <span className="font-semibold tabular-nums text-slate-600">{sectionItems.length}</span>
                </button>
              </h2>
              {open && (
                <ul className="ui-panel overflow-hidden divide-y divide-slate-100">
                  {sectionItems.filter((item) => !isBatchMergeable(item)).map((item) => row(item))}
                  {batch.length > 0 && batchRows(batch)}
                </ul>
              )}
            </section>
          );
        })}

        {visibleKeys.length > 0 && (
          <p className="text-xs text-slate-600">
            Keyboard: <kbd className="font-mono">j</kbd> and <kbd className="font-mono">k</kbd> move,{' '}
            <kbd className="font-mono">Enter</kbd> opens, <kbd className="font-mono">r</kbd> refreshes.
          </p>
        )}
      </>
    );
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Inbox</h1>
          <p className="text-[13px] text-slate-600">
            {connected && snapshot?.fetchedAt && items.length > 0
              ? `${needsYou} of ${items.length} open pull ${items.length === 1 ? 'request' : 'requests'} ${needsYou === 1 ? 'needs' : 'need'} you`
              : 'What needs you now, across all your repositories'}
          </p>
        </div>
        {connected && snapshot?.fetchedAt && (
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-600">Updated {relativeAge(snapshot.fetchedAt, now)}</span>
            {refreshButton('Refresh')}
          </div>
        )}
      </header>

      {connected && refreshError && snapshot?.fetchedAt && (
        <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
          <AlertTriangle className="mt-px h-4 w-4 shrink-0" aria-hidden />
          <p className="min-w-0 break-words select-text">
            <span className="font-semibold">This list may be out of date. It was loaded {relativeAge(snapshot.fetchedAt, now)}.</span>{' '}
            {refreshError}
          </p>
        </div>
      )}

      {connected && snapshot && snapshot.warnings.length > 0 && (
        <details className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
          <summary className="ui-focus cursor-pointer rounded font-semibold">
            This list may be incomplete: {snapshot.warnings.length}{' '}
            {snapshot.warnings.length === 1 ? 'warning' : 'warnings'}
          </summary>
          <ul className="mt-2 space-y-1 break-words select-text">
            {snapshot.warnings.map((warning, i) => (
              <li key={i}>
                <span className="font-semibold">{warning.repository}:</span> {warning.message}
              </li>
            ))}
          </ul>
        </details>
      )}

      {detachedResults.length > 0 && (
        <section aria-label="Results" className="ui-panel sticky top-0 z-10 max-h-40 overflow-y-auto !border-slate-200 px-5 py-3 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-bold text-slate-900">Results</h2>
            <button
              type="button"
              onClick={() => store.dismissResults(detachedResults.map(([key]) => key))}
              className="ui-focus rounded text-xs font-semibold text-brandGreen hover:underline"
            >
              Dismiss all
            </button>
          </div>
          {detachedResults.map(([key, result]) => (
            <ResultMessage key={key} result={result} withTitle onDismiss={() => store.dismissResults([key])} />
          ))}
        </section>
      )}

      {/* Row messages move around, so they are announced from one place that stays mounted. */}
      <p role="status" className="sr-only">
        {Object.values(results)
          .map((result) => `#${result.ref.number}: ${result.message}`)
          .join(' ')}
      </p>

      {content()}

      {dialog?.kind === 'approve' && (
        <ApproveCiDialog
          item={dialog.item}
          onClose={() => setDialog(null)}
          onConfirm={() => {
            closeAfterConfirm(dialog.item);
            void store.approveCi(dialog.item);
          }}
        />
      )}
      {dialog?.kind === 'merge' && (
        <MergeDialog
          items={dialog.items}
          onClose={() => setDialog(null)}
          onConfirm={(method, allowWithoutChecks) => {
            closeAfterConfirm(dialog.items[0]);
            void (dialog.items.length === 1
              ? store.merge(dialog.items[0], method, allowWithoutChecks)
              : store.mergeBots(dialog.items, method));
          }}
        />
      )}
    </div>
  );
};
