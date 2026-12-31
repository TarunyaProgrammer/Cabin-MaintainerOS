import React, { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { RepoOverview, WorkspaceOverview } from '@cabin/shared';
import { periodLabel, type Period } from '../../lib/period';
import { compareMerged, peopleOf } from '../../lib/stats';
import { Dialog } from '../inbox/Dialog';
import { AvatarStack } from '../ui/Avatar';
import { ContributorsDetails } from './ContributorsDetails';
import { comparisonText, MergedDetails } from './MergedDetails';
import { TrendChart } from './TrendChart';

const RECENT_MS = 30 * 86_400_000;

interface GlancePanelProps {
  overview: WorkspaceOverview;
  repositories: RepoOverview[];
  period: Period;
  offset: number;
  now: number;
}

interface SummaryProps {
  title: string;
  value: number;
  note: string;
  onOpen: () => void;
  children?: React.ReactNode;
}

const Summary: React.FC<SummaryProps> = ({ title, value, note, onOpen, children }) => (
  <button
    type="button"
    onClick={onOpen}
    aria-haspopup="dialog"
    className="ui-focus group flex min-h-0 flex-1 items-center gap-4 rounded-[24px] px-4 text-left transition-colors hover:bg-zinc-900/[0.05]"
  >
    <span className="min-w-0 flex-1">
      <span className="block text-[15px] text-zinc-900">{title}</span>
      <span className="mt-1 block text-[34px] leading-10 tabular-nums tracking-[-0.02em] text-ink">{value}</span>
      <span className="block text-zinc-700">{note}</span>
    </span>
    {children}
    <ChevronRight className="h-4 w-4 shrink-0 text-zinc-600 transition-transform group-hover:translate-x-0.5" strokeWidth={1.5} aria-hidden />
    <span className="sr-only">Show details</span>
  </button>
);

/** The numbers that inform but ask for nothing: one line each, everything else in a dialog. */
export const GlancePanel: React.FC<GlancePanelProps> = ({ overview, repositories, period, offset, now }) => {
  const [details, setDetails] = useState<'merged' | 'people' | null>(null);
  const { pullHistory: pulls, viewer } = overview;

  const merged = useMemo(
    () => compareMerged(pulls, period, offset, now),
    [pulls, period.kind, period.start, offset, now]
  );
  const active = useMemo(
    () => peopleOf(pulls, viewer?.login ?? null).filter((person) => person.lastAt >= now - RECENT_MS),
    [pulls, viewer?.login, now]
  );

  return (
    <section style={{ gridArea: 'glance' }} aria-label="At a glance" className="ui-panel flex min-h-0 flex-col gap-1 p-2.5">
      <Summary title="Merged pull requests" value={merged.current} note={comparisonText(merged, period)} onOpen={() => setDetails('merged')}>
        <span className="hidden h-12 w-28 shrink-0 xl:block" aria-hidden>
          <TrendChart values={merged.currentTrend} previous={merged.previousTrend} width={112} height={48} label="" />
        </span>
      </Summary>
      <div className="mx-4 border-t border-zinc-900/10" />
      <Summary title="Active contributors" value={active.length} note="in the last 30 days" onOpen={() => setDetails('people')}>
        {active.length > 0 && <AvatarStack people={active} size={34} className="ring-2 ring-surface" />}
      </Summary>

      {details && (
        <Dialog
          title={details === 'merged' ? `Merged pull requests, ${periodLabel(period)}` : 'Contributors'}
          wide={details === 'people'}
          onClose={() => setDetails(null)}
          footer={
            <button type="button" onClick={() => setDetails(null)} className="ui-button-secondary">
              Close
            </button>
          }
        >
          {details === 'merged' ? (
            <MergedDetails merged={merged} period={period} truncated={overview.historyTruncated} />
          ) : (
            <ContributorsDetails overview={overview} repositories={repositories} now={now} />
          )}
        </Dialog>
      )}
    </section>
  );
};
