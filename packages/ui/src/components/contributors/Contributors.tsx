import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useContributorsStore } from '../../contributors-store';
import { formatAge } from '../../lib/contributors';
import { ClaimsTab } from './ClaimsTab';
import { OverlapsTab } from './OverlapsTab';
import { PeopleTab } from './PeopleTab';
import { PolicyForm } from './PolicyForm';

const TABS = ['claims', 'overlaps', 'people'] as const;
type Tab = (typeof TABS)[number];
const TAB_NAMES: Record<Tab, string> = { claims: 'Claims', overlaps: 'Overlaps', people: 'People' };
const CLOCK_MS = 60 * 1000;

const Notice: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="rounded-2xl border border-slate-200 bg-appSurface px-6 py-10 text-center text-slate-600">{children}</div>
);

export const Contributors: React.FC = () => {
  const { snapshot, policy, hasToken, refreshing, error, load, refresh, receive } = useContributorsStore();
  const [tab, setTab] = useState<Tab>('claims');
  const [now, setNow] = useState(Date.now());
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

  useEffect(() => {
    void load();
    const unsubscribe = window.electronAPI.onContributorsUpdated(receive);
    const clock = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => {
      unsubscribe();
      clearInterval(clock);
    };
  }, [load, receive]);

  useEffect(() => setNow(Date.now()), [snapshot]);

  const onTabKey = (event: React.KeyboardEvent) => {
    const index = TABS.indexOf(tab);
    const target = {
      ArrowRight: (index + 1) % TABS.length,
      ArrowLeft: (index + TABS.length - 1) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    setTab(TABS[target]);
    tabRefs.current[TABS[target]]?.focus();
  };

  const hasData = Boolean(snapshot?.fetchedAt);
  const counts: Record<Tab, number> = {
    claims: snapshot?.claims.length ?? 0,
    overlaps: snapshot?.overlaps.length ?? 0,
    people: snapshot?.contributors.length ?? 0,
  };

  const renderBody = () => {
    if (snapshot && policy && hasData) {
      return (
        <>
          <div role="tablist" aria-label="Contributor views" onKeyDown={onTabKey} className="flex gap-1 border-b border-slate-200">
            {TABS.map((name) => (
              <button
                key={name}
                ref={(element) => {
                  tabRefs.current[name] = element;
                }}
                id={`tab-${name}`}
                type="button"
                role="tab"
                aria-selected={tab === name}
                aria-controls="contributors-panel"
                tabIndex={tab === name ? 0 : -1}
                onClick={() => setTab(name)}
                className={`-mb-px border-b-2 px-4 py-2 font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brandGreen ${
                  tab === name ? 'border-brandGreen text-brandGreen' : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {TAB_NAMES[name]} <span className="font-normal tabular-nums">{counts[name]}</span>
              </button>
            ))}
          </div>
          <div id="contributors-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="select-text space-y-4">
            {tab !== 'overlaps' && <PolicyForm policy={policy} />}
            {tab === 'claims' && <ClaimsTab snapshot={snapshot} policy={policy} now={now} />}
            {tab === 'overlaps' && <OverlapsTab overlaps={snapshot.overlaps} />}
            {tab === 'people' && <PeopleTab snapshot={snapshot} policy={policy} now={now} />}
          </div>
        </>
      );
    }
    if (hasToken === false) {
      return (
        <Notice>
          <p>Cabin needs a GitHub token to read claims and pull requests.</p>
          <Link to="/settings" className="ui-button-primary mt-4 inline-block">
            Add a token in Settings
          </Link>
        </Notice>
      );
    }
    if (error) return <Notice>Nothing has been loaded yet. Use Refresh to try again.</Notice>;
    return (
      <Notice>
        <p role="status">Reading issues and pull requests from GitHub…</p>
      </Notice>
    );
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 text-xs text-slate-700">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-zinc-900">
            <Users aria-hidden className="h-5 w-5 text-zinc-500" />
            Contributors
          </h1>
          <p className="text-slate-600">
            {snapshot?.fetchedAt ? `Updated ${formatAge(snapshot.fetchedAt, now)}` : 'Who asked for which issue, and who is waiting for you.'}
          </p>
        </div>
        {hasToken !== false && (
          <button
            type="button"
            aria-disabled={refreshing}
            onClick={() => !refreshing && void refresh(true)}
            className="ui-button-secondary flex items-center gap-2 !px-4 !py-2 aria-disabled:cursor-default aria-disabled:opacity-60"
          >
            <RefreshCw aria-hidden className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="select-text break-words rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-rose-800">
          {error}
          {snapshot?.fetchedAt && (
            <span className="block">The list below was updated {formatAge(snapshot.fetchedAt, now)}.</span>
          )}
        </p>
      )}
      {hasToken === false && hasData && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-amber-900">
          No GitHub token is saved, so this list is not updated.{' '}
          <Link to="/settings" className="font-semibold underline">
            Open Settings
          </Link>
        </p>
      )}
      {snapshot && snapshot.warnings.length > 0 && (
        <ul className="select-text space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-amber-900">
          {snapshot.warnings.map((warning, index) => (
            <li key={index} className="break-words">
              {warning.repository && <strong className="font-semibold">{warning.repository}: </strong>}
              {warning.message}
            </li>
          ))}
        </ul>
      )}

      {renderBody()}
    </div>
  );
};
