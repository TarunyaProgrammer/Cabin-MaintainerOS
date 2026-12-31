import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Check, KeyRound, Plus } from 'lucide-react';
import type { IssueStage, ItemRef } from '@cabin/shared';
import { useContributorData, useNow } from '../../hooks';
import { isSettled, useIssuesStore } from '../../issues-store';
import { itemKey, moveSelection, relativeAge } from '../../lib/inbox';
import {
  ISSUE_VIEWS,
  NO_ISSUE_FILTERS,
  countStages,
  filterIssues,
  isFiltered,
  selectRange,
  sortIssues,
  startView,
  toggleSelected,
} from '../../lib/issues';
import { repoId } from '../../lib/repos';
import { issuePath, parseIssueParams } from '../../lib/routes';
import { useNewIssueStore } from '../../new-issue-store';
import { useCabinStore } from '../../store';
import { ResultMessage } from '../inbox/ResultMessage';
import { EmptyState } from '../ui/EmptyState';
import { BulkBar } from './BulkBar';
import { ConfirmChange } from './ConfirmChange';
import { IssuePanel } from './IssuePanel';
import { IssueRow } from './IssueRow';
import { IssueToolbar } from './IssueToolbar';
import { NewIssueDialog } from './NewIssueDialog';

const EMPTY_TEXT: Record<IssueStage, { title: string; detail: string }> = {
  needs_you: { title: 'Nobody is waiting for you', detail: 'Requests, questions and quiet assignees show up here.' },
  free: { title: 'Every open issue is taken', detail: 'New issues that nobody works on yet show up here.' },
  in_progress: { title: 'Nobody is assigned right now', detail: 'When you assign somebody, you can follow the issue here.' },
  in_review: { title: 'No pull request solves an open issue yet', detail: 'Issues move here once an open pull request refers to them.' },
};

const NO_KEYS: ReadonlySet<string> = new Set();

const isTextField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && target.matches('input:not([type=checkbox]), textarea, select, [contenteditable]');

const focusRow = (key: string) => document.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`)?.focus();

export const Issues: React.FC = () => {
  const navigate = useNavigate();
  const params = useParams();
  const now = useNow();
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const store = useIssuesStore();
  const { snapshot, refreshing, refreshError, view, filters, sort, selectedKey, pending, results, confirm } = store;
  const creating = useNewIssueStore((state) => state.open);

  const [checked, setChecked] = useState(NO_KEYS);
  const anchor = useRef<string | null>(null);
  const lastIndex = useRef(-1);
  const heading = useRef<HTMLHeadingElement>(null);
  /** Where the focus goes when the panel shows another issue. */
  const focusNext = useRef<'panel' | 'stay'>('panel');

  useContributorData();

  const open = useMemo(() => parseIssueParams(params), [params.owner, params.repo, params.number]);
  const openKey = open ? itemKey(open) : null;

  const items = snapshot?.items ?? [];
  const matching = useMemo(() => filterIssues(items, filters), [items, filters]);
  const counts = useMemo(() => countStages(matching), [matching]);
  const visible = useMemo(() => sortIssues(matching.filter((item) => item.stage === view), sort), [matching, view, sort]);
  const visibleKeys = useMemo(() => visible.map(itemKey), [visible]);
  const chosen = visible.filter((item) => checked.has(itemKey(item)));
  const withRepository = useMemo(() => new Set(items.map((item) => repoId(item).toLowerCase())).size > 1, [items]);
  const filtered = isFiltered(filters);
  const loaded = Boolean(snapshot?.fetchedAt);

  // Issues leave a view when something was done with them. Their messages stay readable above the list.
  const detached = Object.entries(results).filter(([key]) => !visibleKeys.includes(key) && key !== openKey);
  const refused = detached.filter(([, result]) => !result.ok);
  const done = detached.filter(([, result]) => result.ok);

  const show = (ref: ItemRef, focus: 'panel' | 'stay') => {
    focusNext.current = focus;
    store.select(itemKey(ref));
    if (itemKey(ref) === openKey) {
      if (focus === 'panel') heading.current?.focus();
      focusNext.current = 'panel';
    } else {
      navigate(issuePath(ref), { replace: openKey !== null });
    }
  };

  const reply = (ref: ItemRef) => {
    store.requestReply(itemKey(ref));
    show(ref, 'stay');
  };

  const close = useCallback(() => {
    navigate('/issues');
    const key = useIssuesStore.getState().selectedKey;
    // The list is hidden behind the panel in a narrow window, so it has to be back first.
    if (key) requestAnimationFrame(() => focusRow(key));
  }, [navigate]);

  useEffect(() => {
    if (!openKey) return;
    if (focusNext.current === 'panel' && useIssuesStore.getState().replyTo !== openKey) heading.current?.focus();
    focusNext.current = 'panel';
  }, [openKey]);

  // Only when the page opens: answering the last request must not switch the list under the user's hands.
  useLayoutEffect(() => {
    if (loaded && !openKey && !useIssuesStore.getState().viewPicked) store.setView(startView(items));
  }, [loaded]);

  // Opened from another screen: show the list it belongs to.
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (!openKey) revealed.current = null;
    if (!openKey || !loaded || revealed.current === openKey) return;
    revealed.current = openKey;
    const item = items.find((other) => itemKey(other) === openKey);
    if (!item || visibleKeys.includes(openKey)) {
      store.select(openKey);
      return;
    }
    if (filterIssues([item], filters).length === 0) store.setFilters(NO_ISSUE_FILTERS);
    store.setView(item.stage);
    store.select(openKey);
  }, [openKey, loaded]);

  useEffect(() => {
    if (openKey) document.querySelector(`[data-row="${CSS.escape(openKey)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [openKey, view]);

  useEffect(() => {
    const index = selectedKey ? visibleKeys.indexOf(selectedKey) : -1;
    if (index >= 0) {
      lastIndex.current = index;
    } else if (selectedKey && !openKey && lastIndex.current >= 0 && document.activeElement === document.body) {
      const next = moveSelection(visibleKeys, selectedKey, 1, lastIndex.current);
      if (next) focusRow(next);
    }
  }, [visibleKeys, selectedKey]);

  const changeView = (stage: IssueStage) => {
    store.setView(stage, true);
    store.select(null);
    setChecked(NO_KEYS);
    anchor.current = null;
    lastIndex.current = -1;
  };

  const check = (key: string, range: boolean) => {
    // Keys that are filtered out were not shown as selected, so they are not carried along.
    const current = new Set(chosen.map(itemKey));
    setChecked(range ? selectRange(current, visibleKeys, anchor.current, key) : toggleSelected(current, key));
    anchor.current = key;
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (document.querySelector('dialog[open]') || isTextField(event.target)) return;
    const current = openKey ?? selectedKey;
    const item = items.find((other) => itemKey(other) === current);
    if (event.key === 'j' || event.key === 'k') {
      const next = moveSelection(visibleKeys, current, event.key === 'j' ? 1 : -1, lastIndex.current);
      const target = visible.find((other) => itemKey(other) === next);
      if (!target) return;
      const inPanel = Boolean((event.target as Element | null)?.closest?.('[data-issue-panel]'));
      if (openKey) show(target, inPanel ? 'panel' : 'stay');
      if (!inPanel) focusRow(itemKey(target));
    } else if (event.key === 'Escape') {
      if (openKey) close();
      else if (chosen.length > 0) setChecked(NO_KEYS);
    } else if (event.key === 'c' && hasToken) {
      event.preventDefault();
      useNewIssueStore.getState().show();
    } else if (event.key === 'r' && (item || open)) {
      event.preventDefault();
      reply((openKey ? open : item) as ItemRef);
    } else if (event.key === 'x' && current && visibleKeys.includes(current) && !event.repeat) {
      check(current, false);
    }
  };
  const keyHandler = useRef(onKey);
  keyHandler.current = onKey;
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const list = () => {
    if (!loaded) {
      if (refreshError && !refreshing) {
        return (
          <EmptyState icon={AlertTriangle} title="Your issues could not be loaded" detail={refreshError} role="alert">
            <button type="button" onClick={() => void store.refresh(true)} className="ui-button-primary">
              Try again
            </button>
          </EmptyState>
        );
      }
      return (
        <div role="status" className="ui-panel space-y-5 p-6">
          <p className="text-zinc-700">Loading the open issues of your repositories…</p>
          {[66, 48, 58, 36].map((width) => (
            <div key={width} className="ui-skeleton h-4" style={{ width: `${width}%` }} aria-hidden />
          ))}
        </div>
      );
    }
    if (visible.length === 0) {
      const { title, detail } = EMPTY_TEXT[view];
      return filtered ? (
        <EmptyState icon={Check} title="Nothing here matches" detail="Other views may have matches; the numbers above count them.">
          <button type="button" onClick={() => store.setFilters(NO_ISSUE_FILTERS)} className="ui-button-secondary">
            Clear search and filters
          </button>
        </EmptyState>
      ) : (
        <EmptyState icon={Check} title={title} detail={items.length === 0 ? 'There are no open issues on your repositories.' : detail}>
          {view === 'needs_you' && counts.free > 0 && (
            <button type="button" onClick={() => changeView('free')} className="ui-button-secondary">
              See {counts.free} free {counts.free === 1 ? 'issue' : 'issues'}
            </button>
          )}
        </EmptyState>
      );
    }
    return (
      <ul aria-label="Issues" className="ui-panel divide-y divide-zinc-200 [&>li:first-child]:rounded-t-panel [&>li:last-child]:rounded-b-panel">
        {visible.map((item) => {
          const key = itemKey(item);
          return (
            <IssueRow
              key={key}
              item={item}
              rowKey={key}
              now={now}
              withRepository={withRepository}
              selected={key === openKey}
              tabbable={key === selectedKey || (key === visibleKeys[0] && !visibleKeys.includes(selectedKey ?? ''))}
              checked={checked.has(key)}
              selecting={chosen.length > 0}
              pending={pending[key]}
              result={key === openKey ? undefined : results[key]}
              settled={isSettled(results[key], item)}
              onSelect={() => store.select(key)}
              onOpen={() => show(item, 'panel')}
              onReply={() => reply(item)}
              onCheck={(range) => check(key, range)}
              onDismiss={() => {
                focusRow(key);
                store.dismissResults([key]);
              }}
            />
          );
        })}
      </ul>
    );
  };

  if (!hasToken && snapshot && !loaded) {
    return (
      <EmptyState
        icon={KeyRound}
        title="Connect GitHub to see your issues"
        detail="Add a GitHub token in Settings. Cabin then shows who asked for which issue, and what is free or stuck."
      >
        <button type="button" onClick={() => navigate('/settings')} className="ui-button-primary">
          Open Settings
        </button>
      </EmptyState>
    );
  }

  return (
    <div className="relative flex h-full gap-4">
      <div className={`flex min-w-0 flex-1 flex-col gap-3 ${open ? 'max-[1099px]:invisible' : ''}`}>
        <div className="flex shrink-0 items-center justify-between gap-3">
          <div role="group" aria-label="Views" className="ui-segmented min-w-0 overflow-x-auto">
            {ISSUE_VIEWS.map(({ stage, name }) => (
              <button
                key={stage}
                type="button"
                aria-pressed={view === stage}
                onClick={() => changeView(stage)}
                className={`shrink-0 whitespace-nowrap ${open ? '!px-2.5' : ''}`}
              >
                {name} {loaded && <span className="tabular-nums text-zinc-600">{counts[stage]}</span>}
              </button>
            ))}
          </div>
          {hasToken && (
            <button
              type="button"
              onClick={() => useNewIssueStore.getState().show()}
              aria-label="New issue"
              title="New issue (c)"
              className={`ui-button-primary inline-flex shrink-0 items-center gap-2 ${open ? '!h-9 !w-9 justify-center !p-0' : '!px-4 !py-2'}`}
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} aria-hidden />
              {!open && 'New issue'}
            </button>
          )}
        </div>
        {loaded && items.length > 0 && <IssueToolbar items={items} />}

        {/* Row messages move around, so they are announced from one place that stays mounted. */}
        <p role="status" className="sr-only">
          {Object.values(results)
            .map((result) => `#${result.ref.number}: ${result.message}`)
            .join(' ')}
        </p>

        <div className="scroll-fade -mx-1 -mt-2 min-h-0 flex-1 space-y-3 overflow-y-auto px-1 pb-3 pt-2">
          {hasToken && refreshError && loaded && snapshot?.fetchedAt && (
            <p role="alert" className="break-words rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-amber-900">
              Not refreshed, this list is from {relativeAge(snapshot.fetchedAt, now)}. {refreshError}
            </p>
          )}
          {!hasToken && loaded && snapshot?.fetchedAt && (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-amber-900">
              No GitHub token is saved, so this list from {relativeAge(snapshot.fetchedAt, now)} is not updated.
            </p>
          )}
          {snapshot && snapshot.warnings.length > 0 && (
            <details className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-amber-900">
              <summary className="ui-focus cursor-pointer rounded">This list may be incomplete</summary>
              <ul className="mt-2 select-text space-y-1 break-words">
                {snapshot.warnings.map((warning, i) => (
                  <li key={i}>
                    {warning.repository}: {warning.message}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {detached.length > 0 && (
            <section aria-label="Results" className="ui-panel space-y-2 px-5 py-3">
              {done.length === 1 && <ResultMessage result={{ ...done[0][1], snapshotAt: null }} withTitle onDismiss={() => store.dismissResults([done[0][0]])} />}
              {done.length > 1 && (
                <p className="flex items-center gap-2 text-zinc-900">
                  <Check className="h-4 w-4" strokeWidth={1.4} aria-hidden />
                  {done.length} issues changed
                  <button type="button" onClick={() => store.dismissResults(done.map(([key]) => key))} className="ui-focus ml-auto rounded text-xs text-zinc-700 underline underline-offset-4">
                    Dismiss
                  </button>
                </p>
              )}
              {refused.map(([key, result]) => (
                <ResultMessage key={key} result={{ ...result, snapshotAt: null }} withTitle onDismiss={() => store.dismissResults([key])} />
              ))}
            </section>
          )}
          {list()}
        </div>

        {chosen.length > 0 && <BulkBar items={chosen} onClear={() => setChecked(NO_KEYS)} />}
      </div>

      {open && (
        <aside
          data-issue-panel
          aria-label={`Issue #${open.number}`}
          className="ui-panel flex w-[clamp(380px,36vw,440px)] shrink-0 flex-col overflow-hidden !bg-surface max-[1099px]:absolute max-[1099px]:inset-0 max-[1099px]:z-10 max-[1099px]:w-full"
        >
          <IssuePanel issue={open} now={now} headingRef={heading} onClose={close} onLeaveReply={() => heading.current?.focus()} />
        </aside>
      )}

      {confirm && (
        <ConfirmChange
          confirm={confirm}
          onClose={() => store.ask(null)}
          onApplied={(changed) => {
            // What was refused stays selected, ready for another try.
            const { results: latest } = useIssuesStore.getState();
            const done = new Set(changed.map(itemKey).filter((key) => latest[key]?.ok));
            setChecked((current) => new Set([...current].filter((key) => !done.has(key))));
          }}
        />
      )}
      {creating && (
        <NewIssueDialog
          onCreated={(ref) => {
            void store.refresh(true);
            if (ref) navigate(issuePath(ref));
          }}
        />
      )}
    </div>
  );
};
