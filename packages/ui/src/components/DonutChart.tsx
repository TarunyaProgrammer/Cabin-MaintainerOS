import React from 'react';

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

export const DonutChart: React.FC<{ segments: DonutSegment[] }> = ({ segments }) => {
  const total = segments.reduce((sum, s) => sum + s.value, 0);

  // SVG parameters
  const radius = 50;
  const strokeWidth = 14;
  const circumference = 2 * Math.PI * radius;

  let offset = 0;
  const arcs = segments
    .filter((s) => s.value > 0)
    .map((s) => {
      const share = s.value / total;
      const arc = { ...s, share, rotation: offset * 360 };
      offset += share;
      return arc;
    });

  return (
    <div className="flex items-center gap-5 bg-appSurface p-6 select-none">
      <div className="relative h-32 w-32 shrink-0">
        <svg className="h-full w-full -rotate-90" viewBox="0 0 120 120">
          {/* Base track */}
          <circle
            cx="60"
            cy="60"
            r={radius}
            fill="transparent"
            stroke={total === 0 ? '#cbd5e1' : '#f1f5f9'}
            strokeWidth={strokeWidth}
          />
          {arcs.map((arc) => (
            <circle
              key={arc.label}
              cx="60"
              cy="60"
              r={radius}
              fill="transparent"
              stroke={arc.color}
              strokeWidth={strokeWidth}
              strokeDasharray={circumference}
              strokeDashoffset={circumference - arc.share * circumference}
              strokeLinecap="round"
              className="transition-all duration-1000 ease-out origin-center"
              style={{ transform: `rotate(${arc.rotation}deg)` }}
            />
          ))}
        </svg>

        {/* Center label */}
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-3xl font-bold tracking-tight text-slate-800">{total}</span>
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total</span>
        </div>
      </div>

      {/* Legend list */}
      <div className="space-y-2 text-xs font-semibold text-slate-500">
        {segments.map((s) => (
          <div key={s.label} className="flex items-center gap-2">
            <div className="h-3 w-3 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
            <span>{s.label} ({s.value})</span>
          </div>
        ))}
      </div>
    </div>
  );
};
