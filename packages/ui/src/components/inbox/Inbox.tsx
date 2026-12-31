import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Check, ChevronDown, ChevronRight, KeyRound } from 'lucide-react';
import type { InboxItem, NextAction } from '@cabin/shared';
import { useCabinStore } from '../../store';
import { isSectionOpen, useInboxStore } from '../../inbox-store';
import { useInboxItems, useNow } from '../../hooks';
import { useWorkspaceStore } from '../../workspace-store';
import {
  MAX_BATCH_MERGES,
  NO_FILTERS,
  filterItems,
  groupItems,
  isBatchMergeable,
  itemKey,
  moveSelection,
  needsMaintainer,
  pinnedKey,
  relativeAge,
  repositoriesOf,
  repositoryName,
  toReviewRequest,
} from '../../lib/inbox';
import { isStarred } from '../../lib/repos';
import { hasFilters } from '../../lib/views';
import { ReviewAllMenu } from '../review-jobs/ReviewAllMenu';
import { SelectionBar } from '../review-jobs/SelectionBar';
import { useReviewSelection } from '../review-jobs/useReviewSelection';
import { EmptyState } from '../ui/EmptyState';
import { ApproveCiDialog } from './ApproveCiDialog';
import { BatchHeader } from './BatchHeader';
import { InboxRow } from './InboxRow';
import { InboxToolbar } from './InboxToolbar';
import { MergeDialog } from './MergeDialog';
import { ResultMessage } from './ResultMessage';
import { SnoozedSection } from './SnoozedSection';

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

const isTextField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  target.matches('input:not([type=checkbox]), textarea, select, [contenteditable]');

const focusRow = (key: string) =>
  document.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`)?.focus();

export const Inbox: React.FC = () => {
  const navigate = useNavigate();
  const now = useNow();
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const settingsFailed = useCabinStore((state) => state.errorSource === 'settings');
  const [settingsReady, setSettingsReady] = useState(hasToken);
  const store = useInboxStore();
  const { snapshot, refreshing, refreshError, pending, results, filters, openSections, selectedKey, requested } = store;
  const { items, active, snoozed, needsYou: actionable } = useInboxItems();
  const starredRepos = useWorkspaceStore((state) => state.prefs.starredRepos);

  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [focusRequest, setFocusRequest] = useState<string | null>(null);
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

  const sections = useMemo(
    () => groupItems(filterItems(active, filters), (item) => isStarred({ starredRepos }, repositoryName(item))),
    [active, filters, starredRepos]
  );
  const shownSnoozed = useMemo(() => {
    const matching = new Set(filterItems(snoozed.map((entry) => entry.item), filters));
    return snoozed.filter((entry) => matching.has(entry.item));
  }, [snoozed, filters]);
  const visibleItems = useMemo(
    () => sections.filter((section) => isSectionOpen({ openSections }, section.action)).flatMap((section) => section.items),
    [sections, openSections]
  );
  const visibleKeys = useMemo(() => visibleItems.map(itemKey), [visibleItems]);
  const reviewable = useMemo(
    () =>
      visibleItems
        .filter((item) => !isBatchMergeable(item))
        .map((item) => ({ key: itemKey(item), request: toReviewRequest(item) })),
    [visibleItems]
  );
  const selection = useReviewSelection(reviewable);
  const repositories = useMemo(() => repositoriesOf(items), [items]);
  const needsYou = actionable.length;
  const filtered = hasFilters(filters);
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

  // Another screen asked for one item: make it visible, then focus it and start its action.
  useEffect(() => {
    // Read from the store: it is cleared here, so a repeated effect run does nothing.
    if (!requested || !useInboxStore.getState().requested) return;
    store.requestItem(null);
    const item = items.find((other) => itemKey(other) === requested.key);
    if (!item) return;
    if (snoozed.some((entry) => entry.item === item)) void useWorkspaceStore.getState().unsnooze(item);
    if (filterItems([item], filters).length === 0) store.setFilters(NO_FILTERS);
    if (!isSectionOpen({ openSections }, item.nextAction)) store.toggleSection(item.nextAction);
    store.select(requested.key);
    if (requested.startAction && item.nextAction === 'approve_ci') setDialog({ kind: 'approve', item });
    else if (requested.startAction && item.nextAction === 'merge') setDialog({ kind: 'merge', items: [item] });
    else {
      setFocusRequest(requested.key);
      return;
    }
    focusAfterDialog.current = requested.key;
  }, [requested]);

  useEffect(() => {
    if (!focusRequest || !visibleKeys.includes(focusRequest)) return;
    focusRow(focusRequest);
    setFocusRequest(null);
  }, [focusRequest, visibleKeys]);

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
        selection={checkbox ? undefined : selection.forRow(key)}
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
        <BatchHeader
          total={updates.length}
          chosen={chosen.length}
          allChosen={allChosen}
          disabled={selectable.length === 0}
          onToggleAll={() => setChecked(new Set(allChosen ? [] : selectable.map(pinnedKey)))}
          onMerge={() => setDialog({ kind: 'merge', items: chosen })}
        />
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

  const content = () => {
    if (settingsReady && !connected) {
      return (
        <EmptyState
          icon={KeyRound}
          title="Connect GitHub to fill your inbox"
          detail="Add a GitHub token in Settings. Cabin then lists the open pull requests on every repository you own, sorted by what they need from you."
        >
          <button type="button" onClick={() => navigate('/settings')} className="ui-button-primary ui-focus">
            Open Settings
          </button>
        </EmptyState>
      );
    }

    if (!snapshot?.fetchedAt) {
      if (refreshError && !refreshing) {
        return (
          <EmptyState icon={AlertTriangle} title="Your pull requests could not be loaded" detail={refreshError}>
            <button type="button" onClick={() => void store.refresh(true)} className="ui-button-primary">
              Try again
            </button>
          </EmptyState>
        );
      }
      return (
        <div role="status" className="ui-panel space-y-5 p-6">
          <p className="text-zinc-700">Loading the open pull requests of your repositories…</p>
          {[66, 48, 58, 36].map((width) => (
            <div key={width} className="ui-skeleton h-4" style={{ width: `${width}%` }} aria-hidden />
          ))}
        </div>
      );
    }

    return (
      <>
        {needsYou === 0 && (
          <EmptyState
            icon={Check}
            title="Nothing needs you right now"
            detail={
              items.length === 0
                ? 'There are no open pull requests on your repositories.'
                : active.length === 0
                ? 'Every open pull request is snoozed.'
                : 'Every open pull request is waiting on CI, on its contributor, or is still a draft.'
            }
          />
        )}

        {items.length > 0 && <InboxToolbar repositories={repositories} />}

        {filtered && items.length > 0 && !sections.some((section) => needsMaintainer(section.action)) && needsYou > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-zinc-700">
            <p>
              {sections.length === 0
                ? 'No pull requests match these filters.'
                : 'Nothing that needs you matches these filters.'}
            </p>
            <button
              type="button"
              onClick={() => store.setFilters(NO_FILTERS)}
              className="ui-focus rounded text-zinc-900 underline underline-offset-4"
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
              <div className="mb-2 flex items-center gap-1.5">
                <h2 id={`inbox-${action}`}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => store.toggleSection(action)}
                    className="ui-focus ui-section-title flex items-center gap-2 rounded-lg"
                  >
                    <Chevron className="h-4 w-4" strokeWidth={1.4} aria-hidden />
                    {SECTION_TITLES[action]}
                    <span className="text-[13px] tabular-nums text-zinc-600">{sectionItems.length}</span>
                  </button>
                </h2>
                {action === 'review' && open && <ReviewAllMenu items={sectionItems} />}
              </div>
              {open && (
                <ul className="ui-panel overflow-hidden divide-y divide-zinc-200">
                  {sectionItems.filter((item) => !isBatchMergeable(item)).map((item) => row(item))}
                  {batch.length > 0 && batchRows(batch)}
                </ul>
              )}
            </section>
          );
        })}

        <SnoozedSection snoozed={shownSnoozed} now={now} />
      </>
    );
  };

  return (
    <div className="space-y-5">
      <p className="-mt-2 text-zinc-700">
        {connected && snapshot?.fetchedAt && items.length > 0
          ? `${needsYou} of ${items.length} open pull ${items.length === 1 ? 'request' : 'requests'} ${needsYou === 1 ? 'needs' : 'need'} you`
          : 'What needs you now, across all your repositories'}
      </p>

      {connected && refreshError && snapshot?.fetchedAt && (
        <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
          <AlertTriangle className="mt-px h-4 w-4 shrink-0" aria-hidden />
          <p className="min-w-0 break-words select-text">
            <span className="font-semibold">This list may be out of date. It was loaded {relativeAge(snapshot.fetchedAt, now)}.</span>{' '}
            {refreshError}
          </p>
        </div>
      )}

      {connected && snapshot && snapshot.warnings.length > 0 && (
        <details className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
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
        <section aria-label="Results" className="ui-panel sticky top-0 z-10 max-h-40 overflow-y-auto bg-surface px-5 py-3 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="ui-section-title">Results</h2>
            <button
              type="button"
              onClick={() => store.dismissResults(detachedResults.map(([key]) => key))}
              className="ui-focus rounded text-zinc-900 underline underline-offset-4"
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

      <SelectionBar requests={selection.requests} onClear={selection.clear} />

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
