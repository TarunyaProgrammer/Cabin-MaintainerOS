import { create } from 'zustand';
import type { AiToolId, AiToolStatus } from '@cabin/shared';
import { isSameRun, pullKey, pullRef, type AiRun, type AiRuns } from './lib/ai';
import { errorMessage } from './lib/errors';
import { useCabinStore } from './store';

const MAX_LOG_CHARS = 200_000;

type ReviewTarget = Parameters<typeof pullRef>[0] & { targetBranch: string };

interface AiStore {
  tools: AiToolStatus[];
  detecting: boolean;
  detectError: string | null;
  /** By pullKey(). Kept for the session, so a review goes on while other pages are open. */
  runs: Record<string, AiRuns>;

  detectTools: () => Promise<void>;
  runReview: (pr: ReviewTarget, tool: AiToolId) => Promise<void>;
  cancelReview: (pr: ReviewTarget, tool: AiToolId) => Promise<void>;
}

export const useAiStore = create<AiStore>((set, get) => {
  const cancelled = new Set<string>();

  const patchRun = (key: string, tool: AiToolId, patch: (run: AiRun) => Partial<AiRun>) =>
    set((state) => {
      const run = state.runs[key]?.[tool];
      if (!run) return {};
      return { runs: { ...state.runs, [key]: { ...state.runs[key], [tool]: { ...run, ...patch(run) } } } };
    });

  return {
    tools: [],
    detecting: false,
    detectError: null,
    runs: {},

    detectTools: async () => {
      if (get().detecting) return;
      set({ detecting: true, detectError: null });
      try {
        set({ tools: await window.electronAPI.detectAiTools(), detecting: false });
      } catch (err) {
        set({ detecting: false, detectError: errorMessage(err) });
      }
    },

    runReview: async (pr, tool) => {
      const ref = { ...pullRef(pr), tool };
      const key = pullKey(ref);
      const previous = get().runs[key]?.[tool];
      if (previous?.status === 'running') return;

      const startedAt = Date.now();
      const run: AiRun = {
        status: 'running',
        startedAt,
        error: null,
        logs: '',
        result: previous?.result ?? null,
        resultStartedAt: previous?.resultStartedAt ?? null,
      };
      set((state) => ({ runs: { ...state.runs, [key]: { ...state.runs[key], [tool]: run } } }));

      const unsubscribe = window.electronAPI.onReviewLog((event) => {
        if (!isSameRun(event, ref)) return;
        patchRun(key, tool, ({ logs }) => ({ logs: (logs + event.chunk).slice(-MAX_LOG_CHARS) }));
      });

      try {
        const result = await window.electronAPI.runAIReview(ref.owner, ref.repo, ref.prNumber, pr.targetBranch, tool);
        patchRun(key, tool, () => ({ status: 'done', result, resultStartedAt: startedAt }));
        window.electronAPI.playBeep().catch(() => {});
      } catch (err) {
        const wasCancelled = cancelled.has(`${key}/${tool}`);
        patchRun(key, tool, () => ({
          status: wasCancelled ? 'cancelled' : 'failed',
          error: wasCancelled ? null : errorMessage(err),
        }));
      } finally {
        cancelled.delete(`${key}/${tool}`);
        unsubscribe();
      }
    },

    cancelReview: async (pr, tool) => {
      const { owner, repo, prNumber } = pullRef(pr);
      const pull = pullKey({ owner, repo, prNumber });
      if (get().runs[pull]?.[tool]?.status !== 'running') return;
      const key = `${pull}/${tool}`;
      cancelled.add(key);
      try {
        await window.electronAPI.cancelAIReview(owner, repo, prNumber, tool);
      } catch (err) {
        cancelled.delete(key);
        useCabinStore.setState({ error: errorMessage(err), errorSource: 'cancel-ai' });
      }
    },
  };
});
