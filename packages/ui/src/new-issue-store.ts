import { create } from 'zustand';
import type { AiToolId, ItemRef } from '@cabin/shared';
import { errorMessage } from './lib/errors';

const REPOSITORY_KEY = 'cabin.newIssueRepository';

export interface NewIssueForm {
  /** "owner/repo" */
  repository: string;
  title: string;
  body: string;
  labels: string[];
  milestone: number | null;
}

type Written = Pick<NewIssueForm, 'title' | 'body' | 'labels'>;

interface NewIssueStore {
  open: boolean;
  /** Kept while the dialog is closed, so nothing typed is lost. */
  form: NewIssueForm;
  creating: boolean;
  createError: string | null;

  note: string;
  drafting: boolean;
  draftError: string | null;
  similar: { number: number; title: string }[];
  /** What the draft replaced. */
  replaced: Written | null;

  show: () => void;
  hide: () => void;
  change: (patch: Partial<NewIssueForm>) => void;
  setNote: (note: string) => void;
  /** Puts a suggestion into the form. Nothing is created. */
  writeDraft: (tool?: AiToolId) => Promise<void>;
  undoDraft: () => void;
  /** Resolves with the new issue, or null when it was refused or its number is unknown. */
  create: () => Promise<ItemRef | null>;
}

const EMPTY: NewIssueForm = { repository: '', title: '', body: '', labels: [], milestone: null };

export const rememberedRepository = (): string => localStorage.getItem(REPOSITORY_KEY) ?? '';

const split = (repository: string) => {
  const [owner, repo] = repository.split('/');
  return { owner, repo };
};

export const useNewIssueStore = create<NewIssueStore>((set, get) => ({
  open: false,
  form: EMPTY,
  creating: false,
  createError: null,
  note: '',
  drafting: false,
  draftError: null,
  similar: [],
  replaced: null,

  show: () => set({ open: true }),
  hide: () => set({ open: false, createError: null }),

  change: (patch) => {
    if (patch.repository !== undefined && patch.repository !== get().form.repository) {
      // Labels, milestones and similar issues belong to one repository.
      patch = { labels: [], milestone: null, ...patch };
      set({ similar: [] });
    }
    set((state) => ({ form: { ...state.form, ...patch } }));
  },

  setNote: (note) => set({ note }),

  writeDraft: async (tool) => {
    const { note, drafting, form } = get();
    if (drafting || !note.trim() || !form.repository) return;
    set({ drafting: true, draftError: null, similar: [] });
    try {
      const { draft, similar } = await window.electronAPI.draftIssue({ ...split(form.repository), note: note.trim(), tool });
      set((state) => {
        if (state.form.repository !== form.repository) {
          return { drafting: false, draftError: 'The repository was changed, so the draft was not used.' };
        }
        const { title, body, labels } = state.form;
        return {
          drafting: false,
          similar,
          replaced: title || body ? { title, body, labels } : null,
          form: { ...state.form, title: draft.title, body: draft.body, labels: draft.labels },
        };
      });
    } catch (err) {
      set({ drafting: false, draftError: errorMessage(err) });
    }
  },

  undoDraft: () => set((state) => (state.replaced ? { form: { ...state.form, ...state.replaced }, replaced: null } : {})),

  create: async () => {
    const { form, creating } = get();
    if (creating || !form.title.trim() || !form.repository) return null;
    set({ creating: true, createError: null });
    try {
      const { ok, message, ref } = await window.electronAPI.createIssue({
        ...split(form.repository),
        title: form.title.trim(),
        body: form.body,
        labels: form.labels,
        milestone: form.milestone,
      });
      if (!ok) {
        set({ creating: false, createError: message });
        return null;
      }
      localStorage.setItem(REPOSITORY_KEY, form.repository);
      set({
        open: false,
        creating: false,
        form: { ...EMPTY, repository: form.repository },
        note: '',
        similar: [],
        replaced: null,
        draftError: null,
      });
      return ref;
    } catch (err) {
      set({ creating: false, createError: errorMessage(err) });
      return null;
    }
  },
}));
