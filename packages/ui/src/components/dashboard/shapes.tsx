import React from 'react';

const RINGS = 18;
const STEPS = 72;

/** A closed wavy line; the waves drift from ring to ring, which reads as a soft, turning surface. */
const ring = (index: number): string => {
  const t = index / (RINGS - 1);
  const points = Array.from({ length: STEPS }, (_, i) => {
    const angle = (i / STEPS) * Math.PI * 2;
    const radius =
      58 + 34 * t + 5 * Math.sin(3 * angle + t * 2.4) + 3.4 * Math.sin(5 * angle - t * 3.1) + 2 * Math.cos(2 * angle + t);
    return `${(100 + radius * Math.cos(angle)).toFixed(1)},${(100 + radius * Math.sin(angle)).toFixed(1)}`;
  });
  return `M${points.join('L')}Z`;
};

const RING_PATHS = Array.from({ length: RINGS }, (_, i) => ring(i));

export const RingForm: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 200 200" aria-hidden className={className} fill="none">
    <defs>
      <linearGradient id="ring-stroke" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="rgb(var(--on-ink))" stopOpacity="0.95" />
        <stop offset="0.45" stopColor="rgb(var(--on-ink))" stopOpacity="0.12" />
        <stop offset="1" stopColor="rgb(var(--on-ink))" stopOpacity="0.7" />
      </linearGradient>
      <radialGradient id="ring-core" cx="0.42" cy="0.3" r="0.75">
        <stop offset="0" stopColor="rgb(var(--on-ink))" stopOpacity="0.9" />
        <stop offset="0.5" stopColor="rgb(var(--on-ink-muted))" stopOpacity="0.55" />
        <stop offset="1" stopColor="rgb(var(--ink))" stopOpacity="0" />
      </radialGradient>
    </defs>
    <path
      d="M100 66c13 0 17 11 24 21s15 17 11 29-19 15-33 15-32-1-36-14 6-20 13-30 9-21 21-21z"
      fill="url(#ring-core)"
    />
    {RING_PATHS.map((d, i) => (
      <path key={i} d={d} stroke="url(#ring-stroke)" strokeWidth={0.5 + 0.7 * Math.abs(Math.sin(i * 0.9))} opacity={0.25 + 0.6 * Math.abs(Math.sin(i * 0.55))} />
    ))}
  </svg>
);

const FOLDS = Array.from({ length: 16 }, (_, i) => {
  const shift = i * 13;
  return `M${330 + shift * 0.55},320C${300 + shift},${190 - i * 3} ${360 + shift * 1.25},${70 - i * 2} ${620 + shift * 1.5},${-30 + i * 9}`;
});

/** Curved folds behind the contributors, fading out towards the text. */
export const FoldForm: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 860 300" preserveAspectRatio="xMidYMid slice" aria-hidden className={className} fill="none">
    <defs>
      <linearGradient id="fold-stroke" x1="0" y1="1" x2="1" y2="0">
        <stop offset="0" stopColor="rgb(var(--on-ink))" stopOpacity="0" />
        <stop offset="0.5" stopColor="rgb(var(--on-ink))" stopOpacity="0.32" />
        <stop offset="1" stopColor="rgb(var(--on-ink))" stopOpacity="0" />
      </linearGradient>
      <filter id="fold-blur" x="-10%" y="-10%" width="120%" height="120%">
        <feGaussianBlur stdDeviation="2.2" />
      </filter>
    </defs>
    <g filter="url(#fold-blur)">
      {FOLDS.map((d, i) => (
        <path key={i} d={d} stroke="url(#fold-stroke)" strokeWidth={2 + 5 * Math.abs(Math.sin(i * 1.3))} opacity={0.35 + 0.5 * Math.abs(Math.cos(i * 0.8))} />
      ))}
    </g>
  </svg>
);
