import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { InboxService } from '../src/inbox-service';

const snapshot = (id: string) => ({ items: [], fetchedAt: id, warnings: [] });
const documents = new Map<string, unknown>();
const fetch = vi.fn();
const getClient = vi.fn();
const onUpdated = vi.fn();
let inbox: InboxService;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  documents.clear();
  fetch.mockReset().mockResolvedValue(snapshot('fresh'));
  getClient.mockReset().mockResolvedValue({});
  onUpdated.mockReset();
  inbox = new InboxService({
    db: {
      getDocument: async (key: string) => (documents.get(key) as any) ?? null,
      saveDocument: async (key: string, value: unknown) => void documents.set(key, value),
    },
    getClient,
    onUpdated,
    fetch,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('starts empty and reads the cache without a request', async () => {
  expect(await inbox.get()).toEqual({ items: [], fetchedAt: null, warnings: [] });
  documents.set('inbox', snapshot('cached'));
  expect(await inbox.get()).toEqual(snapshot('cached'));
  expect(getClient).not.toHaveBeenCalled();
});

it('stores and announces a refresh, shares a running one and throttles the next', async () => {
  const results = await Promise.all([inbox.refresh(), inbox.refresh(true)]);
  expect(results).toEqual([snapshot('fresh'), snapshot('fresh')]);
  expect(documents.get('inbox')).toEqual(snapshot('fresh'));
  expect(onUpdated).toHaveBeenCalledExactlyOnceWith(snapshot('fresh'));

  expect(await inbox.refresh()).toEqual(snapshot('fresh'));
  expect(fetch).toHaveBeenCalledTimes(1);
  await inbox.refresh(true);
  inbox.resetThrottle();
  await inbox.refresh();
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('keeps the last good snapshot when a refresh fails, without leaking a token', async () => {
  documents.set('inbox', snapshot('cached'));
  fetch.mockRejectedValue(new Error('Bad credentials ghp_abc123'));
  await expect(inbox.refresh(true)).rejects.toThrow('Inbox refresh failed: Bad credentials [REDACTED]');
  await inbox.refreshInBackground();
  expect(await inbox.get()).toEqual(snapshot('cached'));
  expect(onUpdated).not.toHaveBeenCalled();
});

it('asks for a token only when the refresh was forced', async () => {
  getClient.mockResolvedValue(null);
  await expect(inbox.refresh(true)).rejects.toThrow('No GitHub token');
  expect((await inbox.refresh()).fetchedAt).toBeNull();
});

it('reads again after an action, even if a refresh was already running', async () => {
  let finish!: (value: unknown) => void;
  fetch.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  const running = inbox.refresh();
  const followUps = [inbox.refreshAfterAction(), inbox.refreshAfterAction()];
  finish(snapshot('before action'));
  await Promise.all([running, ...followUps]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(await inbox.get()).toEqual(snapshot('fresh'));
});
