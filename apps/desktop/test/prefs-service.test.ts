import { beforeEach, expect, it } from 'vitest';
import { PrefsService, WorkspacePrefsUpdateSchema } from '../src/prefs-service';

const documents = new Map<string, any>();
const ref = { owner: 'me', repo: 'app', number: 1 };
const later = new Date(Date.now() + 3_600_000).toISOString();
let items: any[];
let prefs: PrefsService;

beforeEach(() => {
  documents.clear();
  items = [{ ...ref, headSha: 'a' }];
  const db = {
    getDocument: async (key: string) => documents.get(key) ?? null,
    saveDocument: async (key: string, value: unknown) => void documents.set(key, value),
  };
  prefs = new PrefsService(db as any, async () => ({ items, fetchedAt: 'x', warnings: [] }));
});

it('falls back to a default per field', async () => {
  documents.set('workspace-prefs', { starredRepos: ['me/app'], repoOrder: 'broken', quietHours: { from: 99, to: 1 } });
  expect(await prefs.getPrefs()).toEqual({
    starredRepos: ['me/app'],
    repoOrder: [],
    hiddenRepos: [],
    savedViews: [],
    desktopNotifications: ['new_pull_request', 'claim_requested', 'needs_reply'],
    quietHours: null,
  });
  documents.set('workspace-prefs', 'nonsense');
  expect((await prefs.getPrefs()).starredRepos).toEqual([]);
});

it('turns on needs_reply for older preferences once, unless all popups were off', async () => {
  const triggers = async () => (await prefs.getPrefs()).desktopNotifications;
  documents.set('workspace-prefs', { desktopNotifications: [] });
  expect(await triggers()).toEqual([]);
  documents.set('workspace-prefs', { desktopNotifications: ['ready_to_merge'] });
  expect(await triggers()).toEqual(['ready_to_merge', 'needs_reply']);
  await prefs.savePrefs({ desktopNotifications: ['ready_to_merge'] });
  expect(await triggers()).toEqual(['ready_to_merge']);
});

it('changes only the given fields, also when saves overlap', async () => {
  const update = WorkspacePrefsUpdateSchema.parse({ quietHours: { from: 22, to: 8 } });
  expect(update).toEqual({ quietHours: { from: 22, to: 8 } });
  await Promise.all([
    prefs.savePrefs({ starredRepos: ['me/app'] }),
    prefs.savePrefs(update),
    prefs.savePrefs({ repoOrder: ['me/b'], starredRepos: undefined }),
  ]);
  expect(await prefs.getPrefs()).toMatchObject({
    starredRepos: ['me/app'],
    repoOrder: ['me/b'],
    quietHours: { from: 22, to: 8 },
  });
});

it('drops a snooze when it expires or the head commit changes', async () => {
  await expect(prefs.snooze(ref, new Date(0).toISOString())).rejects.toThrow('future');
  expect(await prefs.snooze(ref, later)).toEqual([{ ...ref, until: later, headSha: 'a' }]);
  expect(await prefs.snooze({ ...ref, owner: 'ME' }, later)).toHaveLength(1);

  items = [];
  expect(await prefs.getSnoozes()).toHaveLength(1);
  items = [{ ...ref, headSha: 'b' }];
  expect(await prefs.getSnoozes()).toEqual([]);

  documents.set('snoozes', [{ ...ref, until: new Date(0).toISOString(), headSha: null }, 'broken']);
  expect(await prefs.getSnoozes()).toEqual([]);
  await prefs.snooze(ref, later);
  expect(documents.get('snoozes')).toHaveLength(1);
  expect(await prefs.unsnooze(ref)).toEqual([]);
});

it('keeps one note per key and deletes an emptied one', async () => {
  await Promise.all([prefs.saveNote({ key: '@ann', body: 'a' }), prefs.saveNote({ key: 'me/app#1', body: 'b' })]);
  expect(await prefs.saveNote({ key: '@ann', body: 'c' })).toMatchObject([{ body: 'c' }, { body: 'b' }]);
  expect(await prefs.saveNote({ key: '@ann', body: ' \n' })).toMatchObject([{ key: 'me/app#1' }]);
});
