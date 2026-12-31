import { create } from 'zustand';
import type { ActionResult, InboxItem, InboxSnapshot, MergeMethod, NextAction } from '@cabin/shared';
import { errorMessage } from './lib/errors';
import {
  NO_FILTERS,
  itemKey,
  matchResults,
  needsMaintainer,
  toPinnedRef,
  type InboxFilters,
} from './lib/inbox';

export type PendingAction = 'approve_ci' | 'merge' | 'rerun';

export interface RowResult extends ActionResult {
  title: string;
  /** The data the maintainer acted on. A finished action is not offered again until newer data arrives. */
  snapshotAt: string | null;
}

export interface ItemRequest {
  key: string;
  /** Also opens the dialog for the item's next action. */
  startAction: boolean;
}

interface InboxStore {
  snapshot: InboxSnapshot | null;
  refreshing: boolean;
  refreshError: string | null;
  pending: Record<string, PendingAction>;
  results: Record<string, RowResult>;

  filters: InboxFilters;
  openSections: Partial<Record<NextAction, boolean>>;
  selectedKey: string | null;
  /** An item another screen asked the inbox to show. */
  requested: ItemRequest | null;

  applySnapshot: (snapshot: InboxSnapshot) => void;
  loadCached: () => Promise<void>;
  refresh: (force?: boolean) => Promise<void>;

  // Failures end up in `results`, so these never reject. The main process then sends a fresh snapshot.
  approveCi: (item: InboxItem) => Promise<void>;
  merge: (item: InboxItem, method: MergeMethod, allowWithoutChecks: boolean) => Promise<void>;
  mergeBots: (items: InboxItem[], method: MergeMethod) => Promise<void>;
  rerunFailedChecks: (item: InboxItem) => Promise<void>;
  dismissResults: (keys: string[]) => void;

  setFilters: (patch: Partial<InboxFilters>) => void;
  toggleSection: (action: NextAction) => void;
  select: (key: string | null) => void;
  requestItem: (request: ItemRequest | null) => void;
}

export const isSectionOpen = (state: Pick<InboxStore, 'openSections'>, action: NextAction): boolean =>
  state.openSections[action] ?? needsMaintainer(action);

const omit = <T>(record: Record<string, T>, keys: string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));

export const useInboxStore = create<InboxStore>((set, get) => {
  let inFlight: Promise<void> | null = null;

  const fetchLatest = async (force: boolean) => {
    set({ refreshing: true });
    try {
      get().applySnapshot(await window.electronAPI.refreshInbox(force));
      set({ refreshing: false });
    } catch (err) {
      set({ refreshing: false, refreshError: errorMessage(err) });
    }
  };

  const run = async (items: InboxItem[], action: PendingAction, call: () => Promise<ActionResult[]>) => {
    const keys = items.map(itemKey);
    if (keys.length === 0 || keys.some((key) => get().pending[key])) return;
    const snapshotAt = get().snapshot?.fetchedAt ?? null;
    set((state) => ({
      pending: { ...state.pending, ...Object.fromEntries(keys.map((key) => [key, action])) },
      results: omit(state.results, keys),
    }));

    let results: ActionResult[];
    try {
      results = matchResults(items, await call());
    } catch (err) {
      const message = errorMessage(err);
      results = items.map(({ owner, repo, number }) => ({ ref: { owner, repo, number }, ok: false, message }));
    }

    set((state) => ({
      pending: omit(state.pending, keys),
      results: {
        // Newest first
        ...Object.fromEntries(
          results.map((result, i) => [keys[i], { ...result, title: items[i].title, snapshotAt }])
        ),
        ...state.results,
      },
    }));
  };

  return {
    snapshot: null,
    refreshing: false,
    refreshError: null,
    pending: {},
    results: {},
    filters: NO_FILTERS,
    openSections: {},
    selectedKey: null,
    requested: null,

    applySnapshot: (snapshot) => {
      const current = get().snapshot?.fetchedAt;
      if (current && snapshot.fetchedAt && Date.parse(snapshot.fetchedAt) < Date.parse(current)) return;
      set({ snapshot, refreshError: null });
    },

    loadCached: async () => {
      try {
        const cached = await window.electronAPI.getInbox();
        if (cached.fetchedAt || !get().snapshot) get().applySnapshot(cached);
      } catch (err) {
        set({ refreshError: errorMessage(err) });
      }
    },

    refresh: (force = false) => {
      inFlight ??= fetchLatest(force).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },

    approveCi: (item) =>
      run([item], 'approve_ci', async () => [await window.electronAPI.approveWorkflowRuns(toPinnedRef(item))]),

    merge: (item, method, allowWithoutChecks) =>
      run([item], 'merge', async () => [
        await window.electronAPI.mergePullRequest(toPinnedRef(item), method, allowWithoutChecks),
      ]),

    mergeBots: (items, method) =>
      run(items, 'merge', () => window.electronAPI.mergeBotPullRequests(items.map(toPinnedRef), method)),

    rerunFailedChecks: (item) =>
      run([item], 'rerun', async () => [await window.electronAPI.rerunFailedChecks(toPinnedRef(item))]),

    dismissResults: (keys) => set((state) => ({ results: omit(state.results, keys) })),

    setFilters: (patch) => set((state) => ({ filters: { ...state.filters, ...patch } })),
    toggleSection: (action) =>
      set((state) => ({ openSections: { ...state.openSections, [action]: !isSectionOpen(state, action) } })),
    select: (selectedKey) => set({ selectedKey }),
    requestItem: (requested) => set({ requested }),
  };
});
