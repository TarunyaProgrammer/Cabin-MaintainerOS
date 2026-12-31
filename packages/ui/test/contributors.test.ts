import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useContributorsStore } from '../src/contributors-store';
import { formatAge, formatHours, sortPeople } from '../src/lib/contributors';

const NOW = Date.parse('2026-06-30T00:00:00Z');
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const person = (login: string, response: number | null, merged = 0) =>
  ({ login, medianFirstResponseHours: response, mergedCount: merged, openPullRequests: [], activeClaims: [] }) as any;

describe('helpers', () => {
  it('sorts people both ways and keeps missing values last', () => {
    const people = [person('b', null), person('a', 5), person('c', 1)];
    const order = (descending: boolean) => sortPeople(people, { key: 'response', descending }).map((p) => p.login);
    expect(order(false)).toEqual(['c', 'a', 'b']);
    expect(order(true)).toEqual(['a', 'c', 'b']);
  });

  it('formats times', () => {
    expect([ago(0), ago(0.02), ago(1), ago(3)].map((iso) => formatAge(iso, NOW))).toEqual(['just now', '28 min ago', '24 h ago', '3 days ago']);
    expect([null, 0, 0.5, 5, 72].map(formatHours)).toEqual(['No data', '1 min', '30 min', '5 h', '3 days']);
  });
});

describe('store', () => {
  const api = {
    getSettings: vi.fn(),
    getContributors: vi.fn(),
    getContributorPolicy: vi.fn(),
    refreshContributors: vi.fn(),
  };
  const store = () => useContributorsStore.getState();
  const snapshot = (fetchedAt: string | null) => ({ contributors: [], claims: [], overlaps: [], fetchedAt, warnings: [] });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('window', { electronAPI: api });
    useContributorsStore.setState({ snapshot: null, policy: null, hasToken: null, error: null });
    api.getSettings.mockResolvedValue({ hasGithubToken: true });
    api.getContributors.mockResolvedValue(snapshot(ago(1)));
    api.getContributorPolicy.mockResolvedValue({ maxActiveClaims: 2, claimInactiveDays: 7 });
  });

  it('keeps old data when the refresh fails', async () => {
    api.refreshContributors.mockRejectedValue(new Error("Error invoking remote method 'contributors:refresh': Error: offline"));
    await store().load();
    expect(store()).toMatchObject({ error: 'offline', refreshing: false, snapshot: { fetchedAt: ago(1) } });
  });

  it('does not refresh without a token', async () => {
    api.getSettings.mockResolvedValue({ hasGithubToken: false });
    await store().load();
    expect(store().hasToken).toBe(false);
    expect(api.refreshContributors).not.toHaveBeenCalled();
  });

  it('ignores a snapshot that is older than the shown one', () => {
    store().receive(snapshot(ago(1)) as any);
    store().receive(snapshot(ago(2)) as any);
    expect(store().snapshot?.fetchedAt).toBe(ago(1));
  });
});
