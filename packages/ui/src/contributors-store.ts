import { create } from 'zustand';
import type { ContributorPolicy, ContributorSnapshot } from '@cabin/shared';
import { errorMessage } from './lib/errors';

interface ContributorsStore {
  snapshot: ContributorSnapshot | null;
  policy: ContributorPolicy | null;
  /** Null until the settings are read. */
  hasToken: boolean | null;
  refreshing: boolean;
  error: string | null;

  load: () => Promise<void>;
  refresh: (force?: boolean) => Promise<void>;
  receive: (snapshot: ContributorSnapshot) => void;
  /** Rejects when the policy could not be saved. */
  savePolicy: (policy: ContributorPolicy) => Promise<void>;
}

export const useContributorsStore = create<ContributorsStore>((set, get) => ({
  snapshot: null,
  policy: null,
  hasToken: null,
  refreshing: false,
  error: null,

  load: async () => {
    try {
      const [settings, snapshot, policy] = await Promise.all([
        window.electronAPI.getSettings(),
        window.electronAPI.getContributors(),
        window.electronAPI.getContributorPolicy(),
      ]);
      set({ hasToken: settings.hasGithubToken, policy });
      get().receive(snapshot);
      if (settings.hasGithubToken) await get().refresh();
    } catch (err) {
      set({ error: errorMessage(err) });
    }
  },

  refresh: async (force) => {
    set({ refreshing: true });
    try {
      const snapshot = await window.electronAPI.refreshContributors(force);
      get().receive(snapshot);
      set({ error: null });
    } catch (err) {
      set({ error: errorMessage(err) });
    } finally {
      set({ refreshing: false });
    }
  },

  receive: (snapshot) =>
    set((state) => {
      const current = state.snapshot?.fetchedAt;
      if (current && (!snapshot.fetchedAt || snapshot.fetchedAt < current)) return {};
      return { snapshot };
    }),

  savePolicy: async (policy) => {
    await window.electronAPI.saveContributorPolicy(policy);
    set({ policy });
  },
}));
