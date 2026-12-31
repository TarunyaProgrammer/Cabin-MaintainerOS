import { create } from 'zustand';
import type { AiToolId, ItemRef, ReviewJob, ReviewRequest } from '@cabin/shared';
import { errorMessage } from './lib/errors';
import { itemKey } from './lib/inbox';
import { MAX_JOBS_PER_BATCH, extendRound, finishedAnnouncement, isActive } from './lib/review-jobs';
import { useCabinStore } from './store';

const MAX_LOG_CHARS = 200_000;
const SHRUNK_KEY = 'cabin.reviewsShrunk';

/** The jobs live in the main process. This mirrors them and holds only how they are shown. */
interface ReviewJobsStore {
  jobs: ReviewJob[];
  /** Output by job id, for jobs that are running or failed. */
  logs: Record<string, string>;
  /** Spoken by the panel's live region. */
  announcement: string;
  shrunk: boolean;
  /** When the panel was last opened on purpose. */
  expandedAt: number;
  /** Job ids to work through with previous and next, and those already decided. */
  round: string[];
  decided: string[];

  /** Loads the jobs and follows their updates until the returned function is called. */
  connect: () => () => void;
  /** Resolves to false when nothing was queued. */
  queue: (requests: ReviewRequest[], options?: { tool?: AiToolId; first?: boolean }) => Promise<boolean>;
  cancel: (ids: string[]) => Promise<void>;
  retry: (id: string) => Promise<void>;
  markSeen: (ids: string[]) => Promise<void>;
  setShrunk: (shrunk: boolean) => void;
  /** Takes a pull request out of the round once the user has decided on it. */
  finishRound: (ref: ItemRef) => void;
}

const report = (err: unknown) => useCabinStore.setState({ error: errorMessage(err), errorSource: 'review-jobs' });

const attempt = async (call: () => Promise<void>): Promise<void> => {
  try {
    await call();
  } catch (err) {
    report(err);
  }
};

export const useReviewJobsStore = create<ReviewJobsStore>((set, get) => {
  const apply = (jobs: ReviewJob[]) =>
    set((state) => {
      const before = new Map(state.jobs.map((job) => [job.id, job]));
      const keepsLog = (job: ReviewJob) =>
        job.state === 'failed' || (isActive(job) && before.get(job.id)?.state !== 'failed');
      return {
        jobs,
        logs: Object.fromEntries(
          jobs.flatMap((job) => (state.logs[job.id] && keepsLog(job) ? [[job.id, state.logs[job.id]]] : []))
        ),
        announcement: finishedAnnouncement(state.jobs, jobs) || state.announcement,
        round: extendRound(state.round, jobs),
      };
    });

  const appendLog = ({ jobId, chunk }: { jobId: string; chunk: string }) =>
    set(({ logs }) => ({ logs: { ...logs, [jobId]: ((logs[jobId] ?? '') + chunk).slice(-MAX_LOG_CHARS) } }));

  return {
    jobs: [],
    logs: {},
    announcement: '',
    shrunk: false,
    expandedAt: 0,
    round: [],
    decided: [],

    connect: () => {
      const api = window.electronAPI;
      let updated = false;
      set({ shrunk: localStorage.getItem(SHRUNK_KEY) === 'true' });
      const offs = [
        api.onReviewJobsUpdated((jobs) => {
          updated = true;
          apply(jobs);
        }),
        api.onReviewLog(appendLog),
        api.onOpenReviews(() => set({ shrunk: false, expandedAt: Date.now() })),
      ];
      void attempt(async () => {
        const jobs = await api.getReviewJobs();
        // An update that arrived meanwhile is newer.
        if (!updated) apply(jobs);
      });
      return () => offs.forEach((off) => off());
    },

    queue: async (requests, options) => {
      if (requests.length === 0) return false;
      try {
        const queued = await window.electronAPI.queueReviews(requests.slice(0, MAX_JOBS_PER_BATCH), options);
        const known = new Set(get().jobs.map((job) => job.id));
        const added = queued.filter((job) => !known.has(job.id));
        if (added.length > 0) apply([...get().jobs, ...added]);
        return true;
      } catch (err) {
        report(err);
        return false;
      }
    },

    cancel: (ids) => attempt(() => window.electronAPI.cancelReviewJobs(ids)),
    retry: (id) => attempt(() => window.electronAPI.retryReviewJob(id)),
    markSeen: (ids) => attempt(() => window.electronAPI.markReviewJobsSeen(ids)),

    setShrunk: (shrunk) => {
      localStorage.setItem(SHRUNK_KEY, String(shrunk));
      set(shrunk ? { shrunk } : { shrunk, expandedAt: Date.now() });
    },

    finishRound: (ref) => {
      const key = itemKey(ref);
      const own = get().jobs.filter((job) => job.state === 'ready' && itemKey(job.ref) === key);
      set((state) => ({ decided: [...new Set([...state.decided, ...own.map((job) => job.id)])] }));
      const unseen = own.filter((job) => !job.seen).map((job) => job.id);
      if (unseen.length > 0) void get().markSeen(unseen);
    },
  };
});
