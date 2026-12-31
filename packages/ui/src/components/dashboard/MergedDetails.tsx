import React from 'react';
import { periodLabel, previousName, type Period } from '../../lib/period';
import type { MergedComparison } from '../../lib/stats';
import { TrendChart } from './TrendChart';

export const comparisonText = ({ current, previous }: MergedComparison, period: Period): string => {
  if (previous === null) return 'No earlier data to compare with';
  const difference = current - previous;
  const than = previousName(period.kind);
  if (difference === 0) return `Same as ${than}`;
  return `${Math.abs(difference)} ${difference > 0 ? 'more' : 'fewer'} than ${than}`;
};

interface MergedDetailsProps {
  merged: MergedComparison;
  period: Period;
  truncated: boolean;
}

export const MergedDetails: React.FC<MergedDetailsProps> = ({ merged, period, truncated }) => (
  <>
    <p className="flex items-baseline gap-3">
      <span className="text-[34px] leading-10 tabular-nums tracking-[-0.02em] text-ink">{merged.current}</span>
      <span className="text-zinc-700">{comparisonText(merged, period)}</span>
    </p>
    <div className="h-28 py-1">
      <TrendChart
        values={merged.currentTrend}
        previous={merged.previousTrend}
        marker
        label={`Merged pull requests, ${periodLabel(period)}: ${merged.current}${
          merged.previous === null ? '' : `, before: ${merged.previous}`
        }`}
      />
    </div>
    <div className="flex gap-4 text-xs text-zinc-700">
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
    {merged.topRepositories.length > 0 ? (
      <ul className="divide-y divide-line">
        {merged.topRepositories.map(({ id, count }) => (
          <li key={id} className="flex items-center gap-2.5 py-2">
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
    <p className="text-xs text-zinc-600">
      Bots are not counted.{truncated && ' GitHub cut the history short, so older merges may be missing.'}
    </p>
  </>
);
