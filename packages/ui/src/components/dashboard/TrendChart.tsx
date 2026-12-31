import React from 'react';
import { smoothPath, toPoints } from '../../lib/curve';

interface TrendChartProps {
  /** May be shorter than `slots` while the period is still running. */
  values: number[];
  previous?: number[] | null;
  slots?: number;
  width?: number;
  height?: number;
  /** Marks the latest value. */
  marker?: boolean;
  label: string;
}

/** Two thin lines: this period in black, the one before in grey. */
export const TrendChart: React.FC<TrendChartProps> = ({
  values,
  previous,
  slots = Math.max(values.length, previous?.length ?? 0),
  width = 260,
  height = 80,
  marker,
  label,
}) => {
  const max = Math.max(1, ...values, ...(previous ?? []));
  const points = toPoints(values, slots, width, height, max);
  const last = points[points.length - 1];
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`-4 -4 ${width + 8} ${height + 8}`}
      preserveAspectRatio="none"
      className="h-full w-full overflow-visible"
      fill="none"
    >
      {previous && (
        <path
          d={smoothPath(toPoints(previous, slots, width, height, max))}
          className="stroke-zinc-400"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      )}
      <path d={smoothPath(points)} className="stroke-ink" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      {marker && last && (
        // A zero-length line keeps the dot round when the drawing is stretched.
        <>
          <path d={`M${last.x},${last.y}h0`} className="stroke-ink" strokeWidth={8} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          <path d={`M${last.x},${last.y}h0`} className="stroke-surface" strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </>
      )}
    </svg>
  );
};
