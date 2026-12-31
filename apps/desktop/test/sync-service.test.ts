import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SyncDependencies, SyncService } from '../src/sync-service';

const cached = [{ id: 'cached' }] as any;
const fetchAssignedReviews = vi.fn();
let deps: { [K in keyof SyncDependencies]: any };
let sync: SyncService;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  fetchAssignedReviews.mockReset().mockResolvedValue([{ id: 'fresh' }]);
  deps = {
    db: { getCachedPullRequests: vi.fn().mockResolvedValue(cached), saveCachedPullRequests: vi.fn() },
    getGitHub: vi.fn().mockResolvedValue({ fetchAssignedReviews }),
    onUpdated: vi.fn(),
    onError: vi.fn(),
  };
  sync = new SyncService(deps);
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('shares a running sync between callers', async () => {
  const results = await Promise.all([sync.sync(false), sync.sync(true)]);
  expect(results).toEqual([cached, cached]);
  expect(fetchAssignedReviews).toHaveBeenCalledOnce();
});

it('throttles background syncs but not forced ones', async () => {
  await sync.sync();
  await sync.sync();
  expect(fetchAssignedReviews).toHaveBeenCalledTimes(1);
  await sync.sync(true);
  sync.resetThrottle();
  await sync.sync();
  expect(fetchAssignedReviews).toHaveBeenCalledTimes(3);
});

it('leaves the cache alone and reports the error when a sync fails', async () => {
  fetchAssignedReviews.mockRejectedValue(new Error('Bad credentials'));
  await expect(sync.sync(true)).rejects.toThrow('GitHub sync failed: Bad credentials');
  await sync.syncInBackground();
  expect(deps.onError).toHaveBeenCalledWith('GitHub sync failed: Bad credentials');
  expect(deps.db.saveCachedPullRequests).not.toHaveBeenCalled();
});

it('asks for a token only when the user forced the sync', async () => {
  deps.getGitHub.mockResolvedValue(null);
  await expect(sync.sync(true)).rejects.toThrow('No GitHub token');
  expect(await sync.sync(false)).toBe(cached);
});

it('does not let a throttled call swallow a forced one', async () => {
  await sync.sync();
  await Promise.all([sync.sync(false), sync.sync(true)]);
  expect(fetchAssignedReviews).toHaveBeenCalledTimes(2);
});
