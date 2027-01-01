import { z } from 'zod';
import { CabinDatabase } from '@cabin/database';
import {
  InboxSnapshot,
  ItemRef,
  Note,
  NoteSchema,
  Snooze,
  SnoozeSchema,
  WorkspacePrefs,
  WorkspacePrefsSchema,
} from '@cabin/shared';
import { KeyedLock } from './keyed-lock';

const PREFS_KEY = 'workspace-prefs';
const SNOOZES_KEY = 'snoozes';
const NOTES_KEY = 'notes';
/** Version 2 added the trigger `needs_reply`. */
const PREFS_VERSION = 2;

const fields = WorkspacePrefsSchema.shape;

/** Without the defaults, which would reset every field an update leaves out. */
export const WorkspacePrefsUpdateSchema = z.object({
  starredRepos: fields.starredRepos.unwrap().optional(),
  repoOrder: fields.repoOrder.unwrap().optional(),
  hiddenRepos: fields.hiddenRepos.unwrap().optional(),
  savedViews: fields.savedViews.unwrap().optional(),
  desktopNotifications: fields.desktopNotifications.unwrap().optional(),
  quietHours: fields.quietHours.unwrap().optional(),
} satisfies Record<keyof WorkspacePrefs, z.ZodType>);

const StoredSnoozeSchema = SnoozeSchema.extend({ headSha: z.string().nullable() });
const StoredNoteSchema = NoteSchema.extend({ updatedAt: z.string() });

export const isSameItem = (a: ItemRef, b: ItemRef) =>
  a.number === b.number &&
  a.owner.toLowerCase() === b.owner.toLowerCase() &&
  a.repo.toLowerCase() === b.repo.toLowerCase();

/** Each field on its own, so one corrupt field does not lose the others. */
export function parsePrefs(stored: unknown): WorkspacePrefs {
  const source = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  const entries = Object.entries(fields).map(([name, schema]) => {
    const parsed = schema.safeParse(source[name]);
    return [name, parsed.success ? parsed.data : schema.parse(undefined)];
  });
  const prefs = Object.fromEntries(entries) as WorkspacePrefs;
  // Who saved preferences before it existed never turned it off, unless they wanted no popups at all
  const { desktopNotifications: triggers } = prefs;
  if (source.version !== PREFS_VERSION && triggers.length > 0 && !triggers.includes('needs_reply')) {
    prefs.desktopNotifications = [...triggers, 'needs_reply'];
  }
  return prefs;
}

function parseEntries<T>(stored: unknown, schema: z.ZodType<T>): T[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((entry) => {
    const parsed = schema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

export class PrefsService {
  private lock = new KeyedLock();

  constructor(
    private db: Pick<CabinDatabase, 'getDocument' | 'saveDocument'>,
    private getInbox: () => Promise<InboxSnapshot>
  ) {}

  async getPrefs(): Promise<WorkspacePrefs> {
    return parsePrefs(await this.db.getDocument(PREFS_KEY));
  }

  savePrefs(update: Partial<WorkspacePrefs>): Promise<WorkspacePrefs> {
    return this.lock.run(PREFS_KEY, async () => {
      const given = Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined));
      const prefs: WorkspacePrefs = { ...(await this.getPrefs()), ...given };
      await this.db.saveDocument(PREFS_KEY, { ...prefs, version: PREFS_VERSION });
      return prefs;
    });
  }

  /** Active snoozes only: neither expired nor superseded by a new head commit. */
  async getSnoozes(): Promise<Snooze[]> {
    const snoozes = parseEntries<Snooze>(await this.db.getDocument(SNOOZES_KEY), StoredSnoozeSchema);
    if (snoozes.length === 0) return [];
    const { items } = await this.getInbox();
    return snoozes.filter((snooze) => {
      if (Date.parse(snooze.until) <= Date.now()) return false;
      const item = items.find((candidate) => isSameItem(candidate, snooze));
      return !item || !snooze.headSha || item.headSha === snooze.headSha;
    });
  }

  snooze(ref: ItemRef, until: string): Promise<Snooze[]> {
    return this.lock.run(SNOOZES_KEY, async () => {
      if (Date.parse(until) <= Date.now()) throw new Error('Choose a time in the future.');
      const others = (await this.getSnoozes()).filter((snooze) => !isSameItem(snooze, ref));
      const item = (await this.getInbox()).items.find((candidate) => isSameItem(candidate, ref));
      const { owner, repo, number } = ref;
      const snoozes = [...others, { owner, repo, number, until, headSha: item?.headSha ?? null }];
      await this.db.saveDocument(SNOOZES_KEY, snoozes);
      return snoozes;
    });
  }

  unsnooze(ref: ItemRef): Promise<Snooze[]> {
    return this.lock.run(SNOOZES_KEY, async () => {
      const snoozes = (await this.getSnoozes()).filter((snooze) => !isSameItem(snooze, ref));
      await this.db.saveDocument(SNOOZES_KEY, snoozes);
      return snoozes;
    });
  }

  /** Last edited first. */
  async getNotes(): Promise<Note[]> {
    return parseEntries<Note>(await this.db.getDocument(NOTES_KEY), StoredNoteSchema);
  }

  /** An empty body deletes the note. */
  saveNote({ key, body }: Pick<Note, 'key' | 'body'>): Promise<Note[]> {
    return this.lock.run(NOTES_KEY, async () => {
      const notes = (await this.getNotes()).filter((note) => note.key !== key);
      if (body.trim()) notes.unshift({ key, body, updatedAt: new Date().toISOString() });
      await this.db.saveDocument(NOTES_KEY, notes);
      return notes;
    });
  }
}
