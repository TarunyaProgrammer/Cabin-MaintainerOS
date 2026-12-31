import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceService } from '../src/workspace-service';

const overview = (fetchedAt: string) => ({
  viewer: null,
  repositories: [],
  pullHistory: [],
  historyTruncated: false,
  fetchedAt,
  warnings: [],
});
const documents = new Map<string, any>();
const fetch = vi.fn();
const getClient = vi.fn();
const onUpdated = vi.fn();
let workspace: WorkspaceService;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  documents.clear();
  fetch.mockReset().mockResolvedValue(overview('fresh'));
  getClient.mockReset().mockResolvedValue({});
  onUpdated.mockReset();
  workspace = new WorkspaceService({
    db: {
      getDocument: async (key: string) => documents.get(key) ?? null,
      saveDocument: async (key: string, value: unknown) => void documents.set(key, value),
    },
    getClient,
    onUpdated,
    fetch,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('stores and announces a refresh, shares a running one and throttles for 15 minutes', async () => {
  expect((await workspace.get()).fetchedAt).toBeNull();
  await Promise.all([workspace.refresh(), workspace.refresh(true)]);
  expect(documents.get('workspace')).toEqual(overview('fresh'));
  expect(onUpdated).toHaveBeenCalledExactlyOnceWith(overview('fresh'));

  vi.advanceTimersByTime(14 * 60 * 1000);
  await workspace.refresh();
  expect(fetch).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60 * 1000);
  await workspace.refresh();
  await workspace.refresh(true);
  workspace.resetThrottle();
  await workspace.refreshInBackground();
  expect(fetch).toHaveBeenCalledTimes(4);
});

it('keeps the last overview when a refresh fails, and asks for a token only when forced', async () => {
  documents.set('workspace', overview('cached'));
  fetch.mockRejectedValue(new Error('Bad credentials ghp_abc123'));
  await expect(workspace.refresh(true)).rejects.toThrow('Workspace refresh failed: Bad credentials [REDACTED]');
  await workspace.refreshInBackground();
  expect(await workspace.get()).toEqual(overview('cached'));

  getClient.mockResolvedValue(null);
  await expect(workspace.refresh(true)).rejects.toThrow('No GitHub token');
  expect(await workspace.refresh()).toEqual(overview('cached'));
});
