import { create } from 'zustand';
import type { ActivityStatus, AppNotification, ItemRef, Note, Snooze, WorkspaceOverview, WorkspacePrefs } from '@cabin/shared';
import { errorMessage } from './lib/errors';
import { mergeOrder, orderRepositories, repoId, sameId, toggleId } from './lib/repos';
import { useCabinStore } from './store';

type PrefsChange = (prefs: WorkspacePrefs) => Partial<WorkspacePrefs>;

interface WorkspaceStore {
  overview: WorkspaceOverview | null;
  refreshing: boolean;
  refreshError: string | null;
  prefs: WorkspacePrefs;
  snoozes: Snooze[];
  notes: Note[];
  notifications: AppNotification[];
  /** Null until it was loaded. */
  activity: ActivityStatus | null;

  applyOverview: (overview: WorkspaceOverview) => void;
  /** Everything that is stored locally. No network. */
  loadCached: () => Promise<void>;
  refresh: (force?: boolean) => Promise<void>;
  refreshActivity: () => Promise<void>;

  // Failures are undone and shown in the error banner, so these never reject.
  /** Shows the change at once. `change` may run again on newer preferences, so keep it pure. */
  updatePrefs: (change: PrefsChange) => Promise<boolean>;
  toggleStar: (id: string) => Promise<boolean>;
  toggleHidden: (id: string) => Promise<boolean>;
  /** Takes the new order of the visible repositories; the others keep their places. */
  reorder: (visibleIds: string[]) => Promise<boolean>;
  snooze: (ref: ItemRef, until: string) => Promise<boolean>;
  unsnooze: (ref: ItemRef) => Promise<boolean>;
  saveNote: (key: string, body: string) => Promise<boolean>;
  markRead: (ids: string[] | 'all') => Promise<boolean>;
}

export const EMPTY_PREFS: WorkspacePrefs = {
  starredRepos: [],
  repoOrder: [],
  hiddenRepos: [],
  savedViews: [],
  desktopNotifications: ['new_pull_request', 'claim_requested', 'needs_reply'],
  quietHours: null,
};

const toRef = ({ owner, repo, number }: ItemRef): ItemRef => ({ owner, repo, number });

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => {
  let confirmed = EMPTY_PREFS;
  let waiting: PrefsChange[] = [];
  let queue: Promise<unknown> = Promise.resolve();
  let inFlight: Promise<void> | null = null;

  const showPrefs = () =>
    set({ prefs: waiting.reduce((prefs, change) => ({ ...prefs, ...change(prefs) }), confirmed) });

  const report = (source: string, err: unknown) =>
    useCabinStore.setState({ error: errorMessage(err), errorSource: source });

  const succeed = (source: string) => {
    if (useCabinStore.getState().errorSource === source) useCabinStore.getState().dismissError();
  };

  const attempt = async (source: string, action: () => Promise<void>): Promise<boolean> => {
    try {
      await action();
      succeed(source);
      return true;
    } catch (err) {
      report(source, err);
      return false;
    }
  };

  const fetchLatest = async (force: boolean) => {
    set({ refreshing: true });
    try {
      get().applyOverview(await window.electronAPI.refreshWorkspace(force));
      set({ refreshing: false });
    } catch (err) {
      set({ refreshing: false, refreshError: errorMessage(err) });
    }
  };

  return {
    overview: null,
    refreshing: false,
    refreshError: null,
    prefs: EMPTY_PREFS,
    snoozes: [],
    notes: [],
    notifications: [],
    activity: null,

    applyOverview: (overview) => {
      const current = get().overview?.fetchedAt;
      if (current && overview.fetchedAt && Date.parse(overview.fetchedAt) < Date.parse(current)) return;
      set({ overview, refreshError: null });
    },

    loadCached: async () => {
      const api = window.electronAPI;
      await Promise.all([
        attempt('workspace', async () => {
          const cached = await api.getWorkspace();
          if (cached.fetchedAt || !get().overview) get().applyOverview(cached);
        }),
        attempt('prefs', async () => {
          confirmed = await api.getPrefs();
          showPrefs();
        }),
        attempt('snoozes', async () => set({ snoozes: await api.getSnoozes() })),
        attempt('notes', async () => set({ notes: await api.getNotes() })),
        attempt('notifications', async () => set({ notifications: await api.getNotifications() })),
        attempt('activity', async () => set({ activity: await api.getActivity() })),
      ]);
    },

    refresh: (force = false) => {
      inFlight ??= fetchLatest(force).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },

    refreshActivity: async () => {
      await attempt('activity', async () => set({ activity: await window.electronAPI.refreshActivity() }));
    },

    updatePrefs: (change) => {
      waiting = [...waiting, change];
      showPrefs();
      const save = queue.then(() =>
        attempt('prefs', async () => {
          try {
            confirmed = await window.electronAPI.savePrefs(change(confirmed));
          } finally {
            waiting = waiting.filter((other) => other !== change);
            showPrefs();
          }
        })
      );
      queue = save;
      return save;
    },

    toggleStar: (id) => get().updatePrefs(({ starredRepos }) => ({ starredRepos: toggleId(starredRepos, id) })),
    toggleHidden: (id) => get().updatePrefs(({ hiddenRepos }) => ({ hiddenRepos: toggleId(hiddenRepos, id) })),
    reorder: (visibleIds) =>
      get().updatePrefs((prefs) => {
        const known = orderRepositories(get().overview?.repositories ?? [], prefs).map(repoId);
        // A repository that is missing from this overview may come back, so its place is kept.
        const missing = prefs.repoOrder.filter((id) => !known.some((other) => sameId(other, id)));
        return { repoOrder: [...mergeOrder(known, visibleIds), ...missing] };
      }),

    snooze: (ref, until) =>
      attempt('snoozes', async () => set({ snoozes: await window.electronAPI.snoozeItem(toRef(ref), until) })),
    unsnooze: (ref) =>
      attempt('snoozes', async () => set({ snoozes: await window.electronAPI.unsnoozeItem(toRef(ref)) })),
    saveNote: (key, body) =>
      attempt('notes', async () => set({ notes: await window.electronAPI.saveNote({ key, body }) })),
    markRead: (ids) =>
      attempt('notifications', async () => set({ notifications: await window.electronAPI.markNotificationsRead(ids) })),
  };
});
