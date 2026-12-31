import { create } from 'zustand';
import type {
  ActionResult,
  IssueChange,
  IssueDetail,
  IssueItem,
  IssueOptions,
  IssueSnapshot,
  IssueStage,
  ItemRef,
} from '@cabin/shared';
import { errorMessage } from './lib/errors';
import { itemKey } from './lib/inbox';
import { NO_ISSUE_FILTERS, matchIssueResults, parseSort, type IssueFilters, type IssueSort } from './lib/issues';
import { repoId } from './lib/repos';

const SORT_KEY = 'cabin.issueSort';
const DRAFTS_KEY = 'cabin.issueReplies';

export interface IssueResult extends ActionResult {
  title: string;
  type: IssueChange['type'];
  /** What the user acted on. The action is not offered again until this object is replaced by newer data. */
  item: IssueItem;
}

interface Loadable<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

/** An edit in progress. Kept outside the panel, so opening another issue does not lose it. */
export interface IssueEdit {
  title: string;
  body: string;
  base: { title: string; body: string; updatedAt: string };
  /** Somebody else changed the text since the edit began. */
  conflict: boolean;
}

/** Changes that wait for a confirmation. */
export interface PendingConfirm {
  items: IssueItem[];
  changes: IssueChange[];
}

interface IssuesStore {
  snapshot: IssueSnapshot | null;
  refreshing: boolean;
  refreshError: string | null;

  view: IssueStage;
  /** The user chose the view, so the page does not choose another one. */
  viewPicked: boolean;
  filters: IssueFilters;
  sort: IssueSort;
  selectedKey: string | null;

  /** By item key. */
  pending: Record<string, IssueChange['type']>;
  results: Record<string, IssueResult>;
  details: Record<string, Loadable<IssueDetail>>;
  /** By lower-case repository id. */
  options: Record<string, Loadable<IssueOptions>>;
  /** Replies that were not sent yet. They survive a restart. */
  replies: Record<string, string>;
  edits: Record<string, IssueEdit>;
  confirm: PendingConfirm | null;
  /** The issue whose reply box should take the focus. */
  replyTo: string | null;

  applySnapshot: (snapshot: IssueSnapshot) => void;
  loadCached: () => Promise<void>;
  refresh: (force?: boolean) => Promise<void>;
  loadDetail: (ref: ItemRef) => Promise<IssueDetail | null>;
  loadOptions: (ref: Pick<ItemRef, 'owner' | 'repo'>) => Promise<void>;

  /** Applies the changes in order. Refusals end up in `results`, so this never rejects. True when all went well. */
  apply: (items: IssueItem[], changes: IssueChange[]) => Promise<boolean>;
  ask: (confirm: PendingConfirm | null) => void;
  dismissResults: (keys: string[]) => void;
  sendReply: (item: IssueItem) => Promise<boolean>;
  saveEdit: (item: IssueItem) => Promise<boolean>;

  setView: (view: IssueStage, picked?: boolean) => void;
  setFilters: (patch: Partial<IssueFilters>) => void;
  setSort: (sort: IssueSort) => void;
  select: (key: string | null) => void;
  setReply: (key: string, body: string) => void;
  requestReply: (key: string | null) => void;
  setEdit: (key: string, edit: IssueEdit | null) => void;
}

const omit = <T>(record: Record<string, T>, keys: string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));

const read = (key: string): string | null => (typeof localStorage === 'undefined' ? null : localStorage.getItem(key));
const write = (key: string, value: string): void => {
  if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
};

const readReplies = (): Record<string, string> => {
  try {
    const value: unknown = JSON.parse(read(DRAFTS_KEY) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, body]) => typeof body === 'string'));
  } catch {
    return {};
  }
};

const toRef = ({ owner, repo, number }: ItemRef): ItemRef => ({ owner, repo, number });

export const useIssuesStore = create<IssuesStore>((set, get) => {
  let inFlight: Promise<void> | null = null;
  // Late answers of an older request must not replace newer ones of the same issue.
  const detailRequests = new Map<string, number>();

  const fetchLatest = async (force: boolean) => {
    set({ refreshing: true });
    try {
      get().applySnapshot(await window.electronAPI.refreshIssues(force));
      set({ refreshing: false });
    } catch (err) {
      set({ refreshing: false, refreshError: errorMessage(err) });
    }
  };

  const setDetail = (key: string, patch: Partial<Loadable<IssueDetail>>) =>
    set((state) => ({
      details: { ...state.details, [key]: { ...(state.details[key] ?? { data: null, loading: false, error: null }), ...patch } },
    }));

  const send = async (items: IssueItem[], change: IssueChange): Promise<ActionResult[]> => {
    try {
      return matchIssueResults(items, await window.electronAPI.changeIssues(items.map(toRef), change));
    } catch (err) {
      const message = errorMessage(err);
      return items.map((item) => ({ ref: toRef(item), ok: false, message }));
    }
  };

  return {
    snapshot: null,
    refreshing: false,
    refreshError: null,
    view: 'needs_you',
    viewPicked: false,
    filters: NO_ISSUE_FILTERS,
    sort: parseSort(read(SORT_KEY)),
    selectedKey: null,
    pending: {},
    results: {},
    details: {},
    options: {},
    replies: readReplies(),
    edits: {},
    confirm: null,
    replyTo: null,

    applySnapshot: (snapshot) => {
      const current = get().snapshot?.fetchedAt;
      if (current && (!snapshot.fetchedAt || Date.parse(snapshot.fetchedAt) < Date.parse(current))) return;
      set({ snapshot, refreshError: null });
    },

    loadCached: async () => {
      try {
        get().applySnapshot(await window.electronAPI.getIssues());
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

    loadDetail: async (ref) => {
      const key = itemKey(ref);
      const request = (detailRequests.get(key) ?? 0) + 1;
      detailRequests.set(key, request);
      setDetail(key, { loading: true, error: null });
      try {
        const data = await window.electronAPI.getIssueDetail(toRef(ref));
        if (detailRequests.get(key) === request) setDetail(key, { data, loading: false });
        return data;
      } catch (err) {
        if (detailRequests.get(key) === request) setDetail(key, { loading: false, error: errorMessage(err) });
        return null;
      }
    },

    loadOptions: async ({ owner, repo }) => {
      const id = repoId({ owner, repo }).toLowerCase();
      const known = get().options[id];
      if (known?.loading) return;
      const patch = (next: Partial<Loadable<IssueOptions>>) =>
        set((state) => ({
          options: { ...state.options, [id]: { ...(state.options[id] ?? { data: null, loading: false, error: null }), ...next } },
        }));
      patch({ loading: true, error: null });
      try {
        patch({ data: await window.electronAPI.getIssueOptions(owner, repo), loading: false });
      } catch (err) {
        patch({ loading: false, error: errorMessage(err) });
      }
    },

    apply: async (items, changes) => {
      const keys = items.map(itemKey);
      if (keys.length === 0 || changes.length === 0 || keys.some((key) => get().pending[key])) return false;

      let remaining = items;
      const results: Record<string, IssueResult> = {};
      const finished = Object.entries(get().results).flatMap(([key, result]) => (result.ok ? [key] : []));
      set((state) => ({ results: omit(state.results, [...keys, ...finished]) }));
      for (const change of changes) {
        const waiting = remaining.map(itemKey);
        set((state) => ({
          pending: { ...omit(state.pending, keys), ...Object.fromEntries(waiting.map((key) => [key, change.type])) },
        }));
        const answers = await send(remaining, change);
        remaining.forEach((item, i) => {
          results[waiting[i]] = { ...answers[i], title: item.title, type: change.type, item };
        });
        remaining = remaining.filter((_, i) => answers[i].ok);
        if (remaining.length === 0) break;
      }
      set((state) => ({ pending: omit(state.pending, keys), results: { ...state.results, ...results } }));

      for (const item of items) {
        if (results[itemKey(item)].ok && get().details[itemKey(item)]) void get().loadDetail(item);
      }
      return Object.values(results).every((result) => result.ok);
    },

    ask: (confirm) => set({ confirm }),
    dismissResults: (keys) => set((state) => ({ results: omit(state.results, keys) })),

    sendReply: async (item) => {
      const key = itemKey(item);
      const body = get().replies[key] ?? '';
      if (!body.trim()) return false;
      const ok = await get().apply([item], [{ type: 'comment', body }]);
      // Whatever was typed while the reply was on its way stays.
      if (ok && get().replies[key] === body) get().setReply(key, '');
      return ok;
    },

    saveEdit: async (item) => {
      const key = itemKey(item);
      const edit = get().edits[key];
      if (!edit) return false;
      const { title, body } = edit;
      const attempt = (expectedUpdatedAt: string) =>
        get().apply([item], [{ type: 'edit', title: title.trim(), body, expectedUpdatedAt }]);
      const finish = () => {
        const now = get().edits[key];
        if (now && now.title === title && now.body === body) get().setEdit(key, null);
        return true;
      };

      if (await attempt(edit.base.updatedAt)) return finish();
      const latest = await get().loadDetail(item);
      if (!latest || latest.item.updatedAt === edit.base.updatedAt) return false;
      const base = { title: latest.item.title, body: latest.body, updatedAt: latest.item.updatedAt };
      const textChanged = base.title !== edit.base.title || base.body !== edit.base.body;
      const current = get().edits[key];
      if (current) get().setEdit(key, { ...current, base, conflict: textChanged });
      // A new comment or label also counts as a change on GitHub, but it cannot be overwritten by an edit.
      if (!textChanged && (await attempt(base.updatedAt))) return finish();
      return false;
    },

    setView: (view, picked = false) => set((state) => ({ view, viewPicked: state.viewPicked || picked })),
    setFilters: (patch) => set((state) => ({ filters: { ...state.filters, ...patch } })),
    setSort: (sort) => {
      write(SORT_KEY, sort);
      set({ sort });
    },
    select: (selectedKey) => set({ selectedKey }),
    setReply: (key, body) => {
      const replies = body ? { ...get().replies, [key]: body } : omit(get().replies, [key]);
      write(DRAFTS_KEY, JSON.stringify(replies));
      set({ replies });
    },
    requestReply: (replyTo) => set({ replyTo }),
    setEdit: (key, edit) => set((state) => ({ edits: edit ? { ...state.edits, [key]: edit } : omit(state.edits, [key]) })),
  };
});

/** True while the result of a finished action is newer than the loaded list. */
export const isSettled = (result: IssueResult | undefined, item: IssueItem): boolean =>
  Boolean(result?.ok) && result?.item === item;
