import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import type { ReviewJob } from '@cabin/shared';
import { useNow } from '../../hooks';
import { TOOL_LABELS } from '../../lib/ai';
import {
  isActive,
  jobLabel,
  mixesRepositories,
  mixesTools,
  pillText,
  statusText,
  trayJobs,
  traySummary,
} from '../../lib/review-jobs';
import { reviewPath } from '../../lib/routes';
import { useReviewJobsStore } from '../../review-jobs-store';
import { JobIcon, Ring } from './JobIcon';

const GAP = 16;
/** Below this width the open panel would cover the findings someone is reading. */
const ROOM_BESIDE_REVIEW = '(min-width: 1100px)';

const useHasRoom = (): boolean => {
  const [hasRoom, setHasRoom] = useState(() => window.matchMedia(ROOM_BESIDE_REVIEW).matches);
  useEffect(() => {
    const query = window.matchMedia(ROOM_BESIDE_REVIEW);
    const update = () => setHasRoom(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return hasRoom;
};

const Status: React.FC<{ job: ReviewJob }> = ({ job }) => {
  const now = useNow(1000);
  return <>{statusText(job, now)}</>;
};

interface JobRowProps {
  job: ReviewJob;
  withRepository: boolean;
  withTool: boolean;
  onRemoved: () => void;
}

const JobRow: React.FC<JobRowProps> = ({ job, withRepository, withTool, onRemoved }) => {
  const { cancel, retry, markSeen } = useReviewJobsStore.getState();
  const navigate = useNavigate();
  const { pathname, state } = useLocation();
  const { owner, repo, number } = job.ref;
  const name = `${job.title}, #${number}`;
  // A failure needs the room for its reason.
  const label = jobLabel(job.ref, withRepository && job.state !== 'failed');
  const dismissable = job.state === 'failed';

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.1 } }}
      transition={{ duration: 0.18 }}
      className="flex items-center gap-3 py-2 pl-5 pr-3"
    >
      <JobIcon job={job} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-zinc-900" title={job.title}>
          <bdi>{job.title}</bdi>
        </p>
        <p
          className={`truncate text-xs tabular-nums ${job.state === 'failed' ? 'text-rose-700' : 'text-zinc-600'}`}
          title={job.error ?? undefined}
        >
          {label}
          {withTool && ` · ${TOOL_LABELS[job.tool]}`} · {job.state === 'reviewing' ? <Status job={job} /> : statusText(job, 0)}
          {job.state === 'ready' && job.outdated && ' · new commits since'}
        </p>
      </div>
      {job.state === 'ready' && (
        <button
          type="button"
          onClick={() =>
            navigate(reviewPath(owner, repo, number), {
              state: {
                from: pathname.startsWith('/review/') ? (state as { from?: string } | null)?.from : pathname,
                tool: job.tool,
              },
            })
          }
          aria-label={`Open the review of ${name}`}
          className="ui-button-secondary !px-3.5 !py-1"
        >
          Open
        </button>
      )}
      {job.state === 'failed' && (
        <button type="button" onClick={() => void retry(job.id)} aria-label={`Retry ${name}`} className="ui-button-secondary !px-3.5 !py-1">
          Retry
        </button>
      )}
      {(dismissable || isActive(job)) && (
        <button
          type="button"
          onClick={() => {
            void (dismissable ? markSeen([job.id]) : cancel([job.id]));
            onRemoved();
          }}
          aria-label={`${dismissable ? 'Dismiss' : 'Cancel'} the review of ${name}`}
          title={dismissable ? 'Dismiss' : 'Cancel'}
          className="ui-icon-button !h-7 !w-7"
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
        </button>
      )}
    </motion.li>
  );
};

/** AI reviews that run in the background, shown over every page until their results are opened. */
export const ReviewTray: React.FC = () => {
  const allJobs = useReviewJobsStore((state) => state.jobs);
  const { pathname } = useLocation();
  // The reply box of an open issue is in this corner
  const besideIssue = /^\/issues\/./.test(pathname);
  const enteredAt = useMemo(() => Date.now(), [pathname]);
  const hasRoom = useHasRoom();
  // In a small window the review page starts with the pill, until the panel is opened there.
  const shrunk = useReviewJobsStore(
    (state) => state.shrunk || (!hasRoom && pathname.startsWith('/review/') && state.expandedAt < enteredAt)
  );
  const announcement = useReviewJobsStore((state) => state.announcement);
  const setShrunk = useReviewJobsStore((state) => state.setShrunk);
  const cancel = useReviewJobsStore((state) => state.cancel);
  const jobs = useMemo(() => trayJobs(allJobs), [allJobs]);
  const visible = jobs.length > 0;
  const active = jobs.filter(isActive);

  // Nothing left to watch, so finished reviews do not keep covering the next page
  const isIdle = active.length === 0;
  useEffect(() => {
    if (isIdle) setShrunk(true);
  }, [pathname]);
  const frame = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);

  useEffect(() => useReviewJobsStore.getState().connect(), []);

  // The scroll area adds this much space at its end, so nothing stays hidden behind the panel.
  useEffect(() => {
    const root = document.documentElement;
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(() => root.style.setProperty('--tray-space', `${element.offsetHeight + GAP}px`));
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--tray-space');
    };
  }, [visible]);

  // The button that was pressed is replaced, so its counterpart takes the focus.
  useLayoutEffect(() => {
    if (toggled.current) toggle.current?.focus();
    toggled.current = false;
  }, [shrunk]);

  const change = (next: boolean) => {
    toggled.current = true;
    setShrunk(next);
  };

  return (
    <>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {visible && (
        <div ref={frame} className={`fixed bottom-7 z-30 ${besideIssue ? 'right-[484px] max-[1099px]:hidden' : 'right-7'}`}>
          {shrunk ? (
            <button
              ref={toggle}
              type="button"
              aria-expanded={false}
              onClick={() => change(false)}
              aria-label={`AI reviews: ${pillText(jobs)}. Show the list`}
              className="ui-popover ui-dialog ui-focus flex h-12 items-center gap-3 !rounded-full pl-4 pr-4 tabular-nums transition-colors hover:bg-zinc-50"
            >
              {active.length > 0 ? <Ring spinning={active.some((job) => job.state !== 'waiting')} /> : <JobIcon job={jobs[0]} />}
              {pillText(jobs)}
              <ChevronUp className="h-4 w-4 text-zinc-600" strokeWidth={1.4} aria-hidden />
            </button>
          ) : (
            <section aria-label="AI reviews" className="ui-popover ui-dialog w-[360px] overflow-hidden">
              <div className="flex items-center justify-between pb-1.5 pl-5 pr-3 pt-3">
                <h2 className="ui-section-title">AI reviews</h2>
                <button
                  ref={toggle}
                  type="button"
                  aria-expanded
                  onClick={() => change(true)}
                  aria-label="Shrink AI reviews"
                  title="Shrink"
                  className="ui-icon-button"
                >
                  <ChevronDown className="h-4 w-4" strokeWidth={1.4} aria-hidden />
                </button>
              </div>
              <ul className="max-h-[clamp(108px,calc(100vh-480px),272px)] overflow-y-auto overflow-x-hidden pb-1">
                <AnimatePresence initial={false}>
                  {jobs.map((job) => (
                    <JobRow
                      key={job.id}
                      job={job}
                      withRepository={mixesRepositories(jobs)}
                      withTool={mixesTools(jobs)}
                      onRemoved={() => toggle.current?.focus()}
                    />
                  ))}
                </AnimatePresence>
              </ul>
              <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-2.5 text-xs text-zinc-600">
                <span className="tabular-nums">{traySummary(jobs)}</span>
                {active.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      void cancel(active.map((job) => job.id));
                      toggle.current?.focus();
                    }}
                    className="ui-focus rounded text-zinc-800 underline-offset-4 hover:underline"
                  >
                    Cancel remaining
                  </button>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </>
  );
};
