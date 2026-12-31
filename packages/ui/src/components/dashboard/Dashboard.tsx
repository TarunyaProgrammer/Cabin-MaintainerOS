import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, KeyRound } from 'lucide-react';
import { useNow, useRepositories } from '../../hooks';
import { getPeriod, parsePeriodKind, suggestPeriodKind, type PeriodKind } from '../../lib/period';
import { useCabinStore } from '../../store';
import { useWorkspaceStore } from '../../workspace-store';
import { EmptyState } from '../ui/EmptyState';
import { ContributorsPanel } from './ContributorsPanel';
import { MergedPanel } from './MergedPanel';
import { RepositoriesPanel } from './RepositoriesPanel';
import { TimelinePanel } from './TimelinePanel';
import { UpNextPanel } from './UpNextPanel';

const PERIOD_KEY = 'cabin.dashboardPeriod';

const Skeleton: React.FC = () => (
  <div role="status" className="dashboard">
    <span className="sr-only">Loading your repositories…</span>
    <div style={{ gridArea: 'timeline' }} className="space-y-5 pt-16" aria-hidden>
      {[70, 45, 60, 30].map((width) => (
        <div key={width} className="ui-skeleton h-7" style={{ width: `${width}%`, marginLeft: `${80 - width}%` }} />
      ))}
    </div>
    {['merged', 'next', 'repos', 'people'].map((area) => (
      <div key={area} style={{ gridArea: area }} className="ui-panel min-h-[240px] space-y-4 p-6" aria-hidden>
        <div className="ui-skeleton h-4 w-1/2" />
        <div className="ui-skeleton h-4 w-1/4" />
      </div>
    ))}
  </div>
);

export const Dashboard: React.FC = () => {
  const navigate = useNavigate();
  const now = useNow(60_000);
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const { overview, refreshing, refreshError, refresh } = useWorkspaceStore();
  const { visible, hidden } = useRepositories();
  const [savedKind, setSavedKind] = useState(() => parsePeriodKind(localStorage.getItem(PERIOD_KEY)));
  const [offset, setOffset] = useState(0);

  if (!overview?.fetchedAt) {
    // An empty cache without a token looks like "still loading" until the settings are known.
    if (!hasToken && overview) {
      return (
        <EmptyState
          icon={KeyRound}
          title="Connect GitHub to see your workspace"
          detail="Add a GitHub token in Settings. Cabin then shows your repositories, their pull requests and the people behind them."
        >
          <button type="button" onClick={() => navigate('/settings')} className="ui-button-primary">
            Open Settings
          </button>
        </EmptyState>
      );
    }
    if (refreshError && !refreshing) {
      return (
        <EmptyState icon={AlertTriangle} title="Your workspace could not be loaded" detail={refreshError} role="alert">
          <button type="button" onClick={() => void refresh(true)} className="ui-button-primary">
            Try again
          </button>
        </EmptyState>
      );
    }
    return <Skeleton />;
  }

  const pulls = overview.pullHistory;
  const kind =
    savedKind ??
    suggestPeriodKind(pulls.filter((pull) => !pull.authorIsBot).map((pull) => Date.parse(pull.createdAt)), now);
  const period = getPeriod(kind, offset, now);
  const changeKind = (next: PeriodKind) => {
    localStorage.setItem(PERIOD_KEY, next);
    setSavedKind(next);
    setOffset(0);
  };

  return (
    <div className="dashboard">
      <TimelinePanel
        repositories={visible}
        pulls={pulls}
        period={period}
        offset={offset}
        now={now}
        onKind={changeKind}
        onOffset={setOffset}
      />
      <MergedPanel pulls={pulls} period={period} offset={offset} now={now} truncated={overview.historyTruncated} />
      <UpNextPanel now={now} />
      <RepositoriesPanel repositories={visible} hiddenCount={hidden.length} />
      <ContributorsPanel overview={overview} repositories={visible} now={now} />
    </div>
  );
};
