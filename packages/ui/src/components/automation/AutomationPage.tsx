import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAutomationStore } from '../../automation-store';
import { useCabinStore } from '../../store';
import { isWaitingForDecision } from '../../lib/automation';
import { Approvals } from './Approvals';
import { ErrorText, smallSecondary } from './parts';
import { Replies } from './Replies';
import { RepositoriesTab } from './RepositoriesTab';
import { Rules } from './Rules';
import { WeeklyReportTab } from './WeeklyReportTab';

const TABS = [
  { id: 'approvals', name: 'Approvals' },
  { id: 'repositories', name: 'Repositories' },
  { id: 'rules', name: 'Rules' },
  { id: 'replies', name: 'Saved replies' },
  { id: 'report', name: 'Weekly report' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** For links such as /automation?tab=repositories. */
const tabFromLink = (search: string): TabId | undefined =>
  TABS.find(({ id }) => id === new URLSearchParams(search).get('tab'))?.id;

export const AutomationPage: React.FC = () => {
  const location = useLocation();
  const { loadStatus, loadError, load, check } = useAutomationStore();
  const count = useAutomationStore((state) => state.proposals.filter(isWaitingForDecision).length);
  const [tab, setTab] = useState<TabId>(tabFromLink(location.search) ?? 'approvals');
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const tabList = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const { loadSettings, loadRepositories } = useCabinStore.getState();
    void loadSettings().finally(() => setSettingsLoaded(true));
    void loadRepositories();
    void check();
  }, []);

  // The key changes with every click on a link, also when the address stays the same
  useEffect(() => {
    const linked = tabFromLink(location.search);
    if (linked) setTab(linked);
  }, [location.key, location.search]);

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
    <div className="space-y-5">

      <div
        ref={tabList}
        role="tablist"
        aria-label="Automation"
        onKeyDown={onTabKey}
        className="ui-segmented w-fit max-w-full overflow-x-auto"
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
            className="ui-focus whitespace-nowrap"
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
        ) : tab === 'repositories' ? (
          <RepositoriesTab />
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
