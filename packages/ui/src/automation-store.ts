import { create } from 'zustand';
import type { AutomationProposal, AutomationRule, SavedReply } from '@cabin/shared';
import { errorMessage } from './lib/errors';

interface AutomationStore {
  loadStatus: 'loading' | 'ready' | 'error';
  loadError: string | null;
  rules: AutomationRule[];
  replies: SavedReply[];
  proposals: AutomationProposal[];

  checking: boolean;
  checkError: string | null;
  capped: boolean;

  busy: Record<string, 'sending' | 'dismissing'>;
  rowErrors: Record<string, string>;
  /** Edited comments that were not sent yet. */
  drafts: Record<string, string>;

  load: () => Promise<void>;
  check: () => Promise<void>;
  /** These two reject when the change is refused. */
  saveRules: (rules: AutomationRule[]) => Promise<void>;
  saveReplies: (replies: SavedReply[]) => Promise<void>;
  setDraft: (id: string, body: string | null) => void;
  /** Sends what the row shows. Returns null when it could not be started. */
  approve: (proposal: AutomationProposal) => Promise<AutomationProposal | null>;
  dismiss: (id: string) => Promise<AutomationProposal | null>;
}

const without = <T>(record: Record<string, T>, id: string): Record<string, T> => {
  const { [id]: _removed, ...rest } = record;
  return rest;
};

export const useAutomationStore = create<AutomationStore>((set, get) => {
  // Late answers of an older request must not replace newer data
  let request = 0;

  const decide = async (
    id: string,
    kind: 'sending' | 'dismissing',
    call: () => Promise<AutomationProposal>
  ): Promise<AutomationProposal | null> => {
    if (get().busy[id]) return null;
    set((state) => ({ busy: { ...state.busy, [id]: kind }, rowErrors: without(state.rowErrors, id) }));
    try {
      const decided = await call();
      request++;
      set((state) => ({
        proposals: state.proposals.map((p) => (p.id === id ? decided : p)),
        drafts: without(state.drafts, id),
      }));
      return decided;
    } catch (err) {
      set((state) => ({ rowErrors: { ...state.rowErrors, [id]: errorMessage(err) } }));
      return null;
    } finally {
      set((state) => ({ busy: without(state.busy, id) }));
      void get().load();
    }
  };

  return {
    loadStatus: 'loading',
    loadError: null,
    rules: [],
    replies: [],
    proposals: [],
    checking: false,
    checkError: null,
    capped: false,
    busy: {},
    rowErrors: {},
    drafts: {},

    load: async () => {
      const current = ++request;
      try {
        const state = await window.electronAPI.getAutomation();
        if (current === request) set({ ...state, loadStatus: 'ready', loadError: null });
      } catch (err) {
        if (current === request && get().loadStatus !== 'ready') {
          set({ loadStatus: 'error', loadError: errorMessage(err) });
        }
      }
    },

    check: async () => {
      if (get().checking) return;
      set({ checking: true, checkError: null });
      try {
        const { capped } = await window.electronAPI.evaluateAutomation();
        set({ capped });
        await get().load();
      } catch (err) {
        set({ checkError: errorMessage(err) });
      } finally {
        set({ checking: false });
      }
    },

    saveRules: async (rules) => {
      await window.electronAPI.saveAutomationRules(rules);
      set({ rules });
      await get().check();
    },

    saveReplies: async (replies) => {
      await window.electronAPI.saveSavedReplies(replies);
      set({ replies });
      await get().check();
    },

    setDraft: (id, body) =>
      set((state) => ({ drafts: body === null ? without(state.drafts, id) : { ...state.drafts, [id]: body } })),

    approve: ({ id, effect }) => {
      const body = effect.type === 'comment' ? (get().drafts[id] ?? effect.body) : undefined;
      return decide(id, 'sending', () => window.electronAPI.approveProposal(id, body));
    },

    dismiss: (id) => decide(id, 'dismissing', () => window.electronAPI.dismissProposal(id)),
  };
});
