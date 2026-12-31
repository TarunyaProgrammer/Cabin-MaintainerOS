import { create } from 'zustand';
import type { ActionResult, ContributorPolicy, ContributorSnapshot, IssueClaim, ItemRef } from '@cabin/shared';
import { itemKey } from './lib/contributors';
import { errorMessage } from './lib/errors';

interface ActionNote {
  ok: boolean;
  message: string;
  startedAt: number;
}

interface ContributorsStore {
  snapshot: ContributorSnapshot | null;
  policy: ContributorPolicy | null;
  /** Null until the settings are read. */
  hasToken: boolean | null;
  refreshing: boolean;
  error: string | null;
  /** Login being changed, per issue. */
  running: Record<string, string>;
  /** Outcome of the last action, per issue. */
  notes: Record<string, ActionNote>;

  load: () => Promise<void>;
  refresh: (force?: boolean) => Promise<void>;
  receive: (snapshot: ContributorSnapshot) => void;
  /** Rejects when the policy could not be saved. */
  savePolicy: (policy: ContributorPolicy) => Promise<void>;
  assign: (claim: IssueClaim, login: string, overrideLimit: boolean) => Promise<void>;
  unassign: (claim: IssueClaim, login: string) => Promise<void>;
}

const without = <T>(record: Record<string, T>, key: string): Record<string, T> => {
  const { [key]: _removed, ...rest } = record;
  return rest;
};

export const useContributorsStore = create<ContributorsStore>((set, get) => {
  const act = async (ref: ItemRef, login: string, action: () => Promise<ActionResult>) => {
    const key = itemKey(ref);
    if (get().running[key]) return;
    const startedAt = Date.now();
    set((state) => ({ running: { ...state.running, [key]: login }, notes: without(state.notes, key) }));
    let note: ActionNote;
    try {
      const { ok, message } = await action();
      note = { ok, message, startedAt };
    } catch (err) {
      note = { ok: false, message: errorMessage(err), startedAt };
    }
    set((state) => ({ running: without(state.running, key), notes: { ...state.notes, [key]: note } }));
  };

  return {
    snapshot: null,
    policy: null,
    hasToken: null,
    refreshing: false,
    error: null,
    running: {},
    notes: {},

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
        // A success note stays until the list was read after that action
        const readAt = snapshot.fetchedAt ? new Date(snapshot.fetchedAt).getTime() : 0;
        const notes = Object.fromEntries(
          Object.entries(state.notes).filter(([, note]) => !note.ok || note.startedAt > readAt)
        );
        return { snapshot, notes };
      }),

    savePolicy: async (policy) => {
      await window.electronAPI.saveContributorPolicy(policy);
      set({ policy });
    },

    assign: ({ owner, repo, number }, login, overrideLimit) =>
      act({ owner, repo, number }, login, () =>
        window.electronAPI.assignClaim({ owner, repo, number, login, overrideLimit })
      ),

    unassign: ({ owner, repo, number }, login) =>
      act({ owner, repo, number }, login, () => window.electronAPI.unassignClaim({ owner, repo, number }, login)),
  };
});
