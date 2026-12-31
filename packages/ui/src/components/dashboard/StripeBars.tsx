import React from 'react';
import { stripeScale, type WeekCount } from '../../lib/stats';

const day = (time: number): string => new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** Bars made of short stripes, on the black panel. */
export const StripeBars: React.FC<{ weeks: WeekCount[]; title: string }> = ({ weeks, title }) => {
  const { max, perStripe } = stripeScale(Math.max(0, ...weeks.map((week) => week.count)));
  const stripes = max / perStripe;
  const total = weeks.reduce((sum, week) => sum + week.count, 0);
  return (
    <figure className="flex h-full min-h-[150px] flex-col">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-[15px]">{title}</span>
        <span className="text-xs tabular-nums text-onInkMuted">{total} in all</span>
      </figcaption>
      <div className="mt-4 flex min-h-0 flex-1 gap-3">
        <div className="relative w-5 text-right text-xs leading-none tabular-nums text-onInkMuted" aria-hidden>
          {[max, max / 2, 0].map((value) => (
            <span key={value} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - value / max) * 100}%` }}>
              {value}
            </span>
          ))}
        </div>
        <ul className="flex flex-1 items-end gap-1.5 border-b border-onInk/30">
          {weeks.map((week) => (
            <li key={week.start} title={`Week from ${day(week.start)}: ${week.count} merged`} className="flex h-full min-w-0 flex-1 flex-col-reverse">
              <span className="sr-only">
                Week from {day(week.start)}: {week.count} merged
              </span>
              {Array.from({ length: Math.ceil(week.count / perStripe) }, (_, i) => (
                <span key={i} aria-hidden className="flex items-end" style={{ height: `${100 / stripes}%` }}>
                  <span className="h-[58%] max-h-[7px] w-full rounded-[1px] bg-onInk" />
                </span>
              ))}
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-2 flex justify-between pl-8 text-xs text-onInkMuted" aria-hidden>
        <span>{day(weeks[0].start)}</span>
        <span>This week</span>
      </div>
    </figure>
  );
};
