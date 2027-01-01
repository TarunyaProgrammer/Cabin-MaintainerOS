import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ActivityService } from '../src/activity-service';

const NOW = '2026-06-10T12:00:00.000Z';
const OLD = '2026-06-01T12:00:00.000Z';
const documents = new Map<string, any>();
const addActivity = vi.fn();
const fetch = vi.fn();
const onUpdated = vi.fn();
let notify: string[] | null;
let client: any;

const create = () =>
  new ActivityService({
    db: {
      getDocument: async (key: string) => documents.get(key) ?? null,
      saveDocument: async (key: string, value: unknown) => void documents.set(key, value),
    },
    getClient: async () => client,
    getRules: async () => ({ autoAssign: [], notify }),
    notifications: { addActivity },
    onUpdated,
    fetch,
  });
const repo = (name: string, cursor: string | null, events: any[] = []) => ({ owner: 'me', repo: name, cursor, events, answers: [] });
const found = (repositories: any[], warnings: any[] = []) => ({ repositories, listed: repositories, warnings });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.resetAllMocks();
  documents.clear();
  notify = null;
  client = {};
});
afterEach(() => {
  vi.useRealTimers();
});

it('moves only the cursors of repositories that were read', async () => {
  documents.set('activity-cursor', { 'me/app': OLD, 'me/bad': OLD });
  const warnings = [{ repository: 'me/bad', message: 'failed' }];
  fetch.mockResolvedValue(found([repo('App', NOW, ['event']), repo('bad', null)], warnings));
  const service = create();
  expect(await service.refresh()).toMatchObject({ checkedAt: NOW, checking: false, error: null, warnings });
  expect(fetch.mock.calls[0][1].cursorOf({ owner: 'me', repo: 'App' })).toBe(OLD);
  expect(addActivity).toHaveBeenCalledWith(['event'], []);
  expect(documents.get('activity-cursor')).toEqual({ 'me/app': NOW, 'me/bad': OLD });
});

it('reads the same time again when the notifications could not be stored', async () => {
  documents.set('activity-cursor', { 'me/app': OLD });
  fetch.mockResolvedValue(found([repo('app', NOW)]));
  addActivity.mockRejectedValueOnce(new Error('disk full'));
  const service = create();
  expect(await service.refresh()).toMatchObject({ checkedAt: null, checking: false, error: 'disk full' });
  expect(documents.get('activity-cursor')).toEqual({ 'me/app': OLD });
  // A failure does not start the throttle
  expect(await service.refresh()).toMatchObject({ checkedAt: NOW, error: null });
  expect(documents.get('activity-cursor')).toEqual({ 'me/app': NOW });
});

it('forgets the cursor of a repository the user left out', async () => {
  documents.set('activity-cursor', { 'me/app': OLD, 'me/off': OLD, 'me/unlisted': OLD });
  notify = ['me/app', 'me/unlisted'];
  fetch.mockResolvedValue({ repositories: [], listed: [repo('app', null), repo('off', null)], warnings: [] });
  await create().refresh();
  expect(fetch.mock.calls[0][1].isWanted({ owner: 'me', repo: 'off' })).toBe(false);
  expect(documents.get('activity-cursor')).toEqual({ 'me/app': OLD, 'me/unlisted': OLD });
});

it('shares a running refresh and waits between two, unless forced', async () => {
  fetch.mockResolvedValue(found([]));
  const service = create();
  await Promise.all([service.refresh(), service.refresh(true)]);
  await service.refresh();
  expect(fetch).toHaveBeenCalledTimes(1);
  await service.refresh(true);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps the time of the last use until the next start', async () => {
  documents.set('last-used', { at: OLD });
  const service = create();
  await service.start();
  await service.touch();
  expect(service.getStatus().awaySince).toBe(OLD);
  const next = create();
  await next.start();
  expect(next.getStatus().awaySince).toBe(NOW);
  documents.set('last-used', 'broken');
  const first = create();
  await first.start();
  expect(first.getStatus().awaySince).toBe('2026-06-09T12:00:00.000Z');
});

it('reports a missing token only when the user asked', async () => {
  client = null;
  const service = create();
  expect((await service.refresh()).error).toBeNull();
  expect((await service.refresh(true)).error).toContain('token');
});
