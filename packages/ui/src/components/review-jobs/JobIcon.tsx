import React from 'react';
import { Check, X } from 'lucide-react';
import type { ReviewJob } from '@cabin/shared';
import { verdictOf } from '../../lib/review-jobs';

export const Ring: React.FC<{ spinning?: boolean; className?: string }> = ({ spinning, className = 'h-5 w-5' }) => (
  <svg viewBox="0 0 20 20" fill="none" strokeWidth="1.75" aria-hidden className={`shrink-0 ${spinning ? 'animate-spin' : ''} ${className}`}>
    <circle cx="10" cy="10" r="8.5" className="stroke-zinc-300" />
    {spinning && <path d="M10 1.5a8.5 8.5 0 0 1 8.5 8.5" strokeLinecap="round" className="stroke-ink" />}
  </svg>
);

const CIRCLE = 'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full';

/** Decorative: the state is always written next to it. */
export const JobIcon: React.FC<{ job: ReviewJob }> = ({ job }) => {
  if (job.state === 'ready') {
    const verdict = job.result ? verdictOf(job.result) : 'good';
    const high = (job.result?.highSeverityFindings.length ?? 0) > 0;
    return verdict === 'good' || verdict === 'notes' ? (
      <span aria-hidden className={`${CIRCLE} border border-zinc-900 text-zinc-900`}>
        <Check className="h-3 w-3" strokeWidth={2} />
      </span>
    ) : (
      <span aria-hidden className={`${CIRCLE} ${high ? 'bg-rose-700' : 'bg-ink'} text-[13px] font-medium leading-none text-onInk`}>
        !
      </span>
    );
  }
  if (job.state === 'failed') {
    return (
      <span aria-hidden className={`${CIRCLE} border border-rose-700 text-rose-700`}>
        <X className="h-3 w-3" strokeWidth={2} />
      </span>
    );
  }
  return <Ring spinning={job.state !== 'waiting'} />;
};
