import React, { useEffect, useRef, useState } from 'react';
import { Zap } from 'lucide-react';
import { useAutomationStore } from '../../automation-store';
import { useCabinStore } from '../../store';
import { isWaitingForDecision } from '../../lib/automation';
import { Approvals } from './Approvals';
import { ErrorText, smallSecondary } from './parts';
import { Replies } from './Replies';
import { Rules } from './Rules';
import { WeeklyReportTab } from './WeeklyReportTab';

const TABS = [
  { id: 'approvals', name: 'Approvals' },
  { id: 'rules', name: 'Rules' },
  { id: 'replies', name: 'Saved replies' },
  { id: 'report', name: 'Weekly report' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export const AutomationPage: React.FC = () => {
  const { loadStatus, loadError, load, check } = useAutomationStore();
  const count = useAutomationStore((state) => state.proposals.filter(isWaitingForDecision).length);
  const [tab, setTab] = useState<TabId>('approvals');
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const tabList = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const { loadSettings, loadRepositories } = useCabinStore.getState();
    void loadSettings().finally(() => setSettingsLoaded(true));
    void loadRepositories();
    void check();
  }, []);

  const onTabKey = (e: React.KeyboardEvent) => {
    const index = TABS.findIndex(({ id }) => id === tab);
    const next = {
      ArrowRight: (index + 1) % TABS.length,
      ArrowLeft: (index + TABS.length - 1) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setTab(TABS[next].id);
    tabList.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next].focus();
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="space-y-1">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-zinc-900">
          <Zap className="h-5 w-5 text-zinc-500" aria-hidden />
          Automation
        </h1>
        <p className="text-xs text-zinc-500">Rules suggest the routine work. You approve every comment and change.</p>
      </div>

      <div
        ref={tabList}
        role="tablist"
        aria-label="Automation"
        onKeyDown={onTabKey}
        className="flex gap-1 border-b border-slate-200"
      >
        {TABS.map(({ id, name }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls="automation-panel"
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
              tab === id ? 'border-brandGreen text-brandGreen' : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            {name}
            {id === 'approvals' && count > 0 && ` (${count})`}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="automation-panel" aria-labelledby={`tab-${tab}`}>
        {loadStatus === 'error' ? (
          <div className="space-y-3">
            <ErrorText>{loadError}</ErrorText>
            <button type="button" onClick={() => void load()} className={smallSecondary}>
              Try again
            </button>
          </div>
        ) : loadStatus === 'loading' || !settingsLoaded ? (
          <div role="status" className="space-y-px">
            <span className="sr-only">Loading</span>
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-20 animate-pulse border border-slate-200 bg-white first:rounded-t-xl last:rounded-b-xl" />
            ))}
          </div>
        ) : tab === 'approvals' ? (
          <Approvals onOpenRules={() => setTab('rules')} />
        ) : tab === 'rules' ? (
          <Rules />
        ) : tab === 'replies' ? (
          <Replies />
        ) : (
          <WeeklyReportTab />
        )}
      </div>
    </div>
  );
};
