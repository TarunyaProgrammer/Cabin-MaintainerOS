import React, { useMemo } from 'react';
import type { PullHistoryItem } from '@cabin/shared';
import { periodLabel, previousName, type Period } from '../../lib/period';
import { compareMerged, type MergedComparison } from '../../lib/stats';
import { TrendChart } from './TrendChart';

interface MergedPanelProps {
  pulls: PullHistoryItem[];
  period: Period;
  offset: number;
  now: number;
  truncated: boolean;
}

const comparisonText = ({ current, previous }: MergedComparison, period: Period): string => {
  if (previous === null) return 'No earlier data to compare with';
  const difference = current - previous;
  const than = previousName(period.kind);
  if (difference === 0) return `Same as ${than}`;
  return `${Math.abs(difference)} ${difference > 0 ? 'more' : 'fewer'} than ${than}`;
};

export const MergedPanel: React.FC<MergedPanelProps> = ({ pulls, period, offset, now, truncated }) => {
  const merged = useMemo(
    () => compareMerged(pulls, period, offset, now),
    [pulls, period.kind, period.start, offset, now]
  );
  const top = merged.topRepositories.slice(0, 3);

  return (
    <section style={{ gridArea: 'merged' }} aria-labelledby="merged-title" className="ui-panel flex min-h-0 flex-col px-6 pb-5 pt-6">
      <h2 id="merged-title" className="ui-section-title">
        Merged pull requests
      </h2>
      <p className="mt-2 text-xs text-zinc-700">{periodLabel(period)}</p>
      <p className="text-[28px] font-normal leading-9 tabular-nums tracking-[-0.02em] text-ink">{merged.current}</p>
      <p className="text-xs text-zinc-700">{comparisonText(merged, period)}</p>

      <div className="my-3 min-h-[48px] flex-1">
        <TrendChart
          values={merged.currentTrend}
          previous={merged.previousTrend}
          marker
          label={`Merged pull requests, ${periodLabel(period)}: ${merged.current}${
            merged.previous === null ? '' : `, before: ${merged.previous}`
          }`}
        />
      </div>
      <div className="mb-3 flex gap-4 text-xs text-zinc-700">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 bg-ink" aria-hidden />
          This period
        </span>
        {merged.previousTrend && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-px w-4 bg-zinc-400" aria-hidden />
            Before
          </span>
        )}
      </div>

      {top.length > 0 ? (
        <ul className="space-y-2">
          {top.map(({ id, count }) => (
            <li key={id} className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink" aria-hidden />
              <span className="min-w-0 flex-1 truncate" title={id}>
                {id.split('/')[1]}
              </span>
              <span className="tabular-nums text-zinc-900">{count}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-zinc-700">Nothing was merged in this period.</p>
      )}
      <p className="mt-2.5 text-xs text-zinc-600">
        Bots are not counted.{truncated && ' GitHub cut the history short, so older merges may be missing.'}
      </p>
    </section>
  );
};
