import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, SlidersHorizontal } from 'lucide-react';
import type { PullHistoryItem, RepoOverview } from '@cabin/shared';
import { repositoryName } from '../../lib/inbox';
import { PERIOD_KINDS, periodLabel, type Period, type PeriodKind } from '../../lib/period';
import { repoId } from '../../lib/repos';
import { pullsInPeriod } from '../../lib/timeline';
import { Popover } from '../ui/Popover';
import { Timeline } from './Timeline';

const KIND_NAMES: Record<PeriodKind, string> = { day: 'Day', week: 'Week', month: 'Month', year: 'Year' };
const BOTS_KEY = 'cabin.timelineBots';

interface TimelinePanelProps {
  repositories: RepoOverview[];
  pulls: PullHistoryItem[];
  period: Period;
  offset: number;
  now: number;
  onKind: (kind: PeriodKind) => void;
  onOffset: (offset: number) => void;
}

const LegendEntry: React.FC<{ swatch: string; children: React.ReactNode }> = ({ swatch, children }) => (
  <span className="flex items-center gap-2.5">
    <span className={`h-2.5 w-5 rounded-full border border-ink ${swatch}`} aria-hidden />
    {children}
  </span>
);

export const TimelinePanel: React.FC<TimelinePanelProps> = ({
  repositories,
  pulls,
  period,
  offset,
  now,
  onKind,
  onOffset,
}) => {
  const [withBots, setWithBots] = useState(() => localStorage.getItem(BOTS_KEY) === 'true');

  const { rows, hiddenBots } = useMemo(() => {
    const inPeriod = pullsInPeriod(pulls, period, now);
    const shown = withBots ? inPeriod : inPeriod.filter((pull) => !pull.authorIsBot);
    const byRepo = new Map<string, PullHistoryItem[]>();
    for (const pull of shown) {
      const key = repositoryName(pull).toLowerCase();
      byRepo.set(key, [...(byRepo.get(key) ?? []), pull]);
    }
    return {
      rows: repositories.flatMap((repo) => {
        const own = byRepo.get(repoId(repo).toLowerCase());
        return own ? [{ id: repoId(repo), name: repo.repo, pulls: own }] : [];
      }),
      hiddenBots: inPeriod.length - shown.length,
    };
  }, [repositories, pulls, period.start, period.end, withBots, now]);

  const toggleBots = () => {
    localStorage.setItem(BOTS_KEY, String(!withBots));
    setWithBots(!withBots);
  };

  return (
    <section style={{ gridArea: 'timeline' }} aria-label="Pull request timeline" className="flex min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div className="flex items-center gap-1 text-zinc-900">
          <h2 className="sr-only">Pull request timeline</h2>
          <span aria-live="polite" className="text-[17px] tracking-[-0.01em] tabular-nums">
            {periodLabel(period)}
          </span>
          <button type="button" onClick={() => onOffset(offset + 1)} aria-label="Previous period" className="ui-icon-button ml-1 !h-7 !w-7">
            <ChevronLeft className="h-4 w-4" strokeWidth={1.5} aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => onOffset(offset - 1)}
            disabled={offset === 0}
            aria-label="Next period"
            className="ui-icon-button !h-7 !w-7"
          >
            <ChevronRight className="h-4 w-4" strokeWidth={1.5} aria-hidden />
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <div role="group" aria-label="Period" className="ui-segmented">
            {PERIOD_KINDS.map((kind) => (
              <button key={kind} type="button" aria-pressed={kind === period.kind} onClick={() => onKind(kind)}>
                {KIND_NAMES[kind]}
              </button>
            ))}
          </div>
          <Popover
            label="Timeline options"
            kind="dialog"
            trigger={(props) => (
              <button type="button" {...props} aria-label="Colour key and options" title="Colour key and options" className="ui-icon-button">
                <SlidersHorizontal className="h-4 w-4" strokeWidth={1.4} aria-hidden />
              </button>
            )}
          >
            {() => (
              <div className="space-y-3 p-2.5 text-[13px]">
                <div className="space-y-2">
                  <LegendEntry swatch="bg-ink">Open</LegendEntry>
                  <LegendEntry swatch="bg-surface">Merged</LegendEntry>
                  <LegendEntry swatch="ui-hatched">Closed without merging</LegendEntry>
                </div>
                <label className="flex cursor-pointer items-center gap-2 border-t border-line pt-3">
                  <input type="checkbox" checked={withBots} onChange={toggleBots} />
                  Show bots{hiddenBots > 0 && ` (${hiddenBots})`}
                </label>
              </div>
            )}
          </Popover>
        </div>
      </div>

      <Timeline rows={rows} period={period} now={now} />
    </section>
  );
};
