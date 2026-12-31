import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useContributorsStore } from '../src/contributors-store';
import { daysSince, formatAge, formatHours, groupClaims, needsOverride, sortPeople } from '../src/lib/contributors';

const NOW = Date.parse('2026-06-30T00:00:00Z');
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const claim = (number: number, state: string, days: number, requestedDays?: number) =>
  ({
    owner: 'me',
    repo: 'app',
    number,
    state,
    lastActivityAt: ago(days),
    requests: requestedDays === undefined ? [] : [{ login: 'ann', requestedAt: ago(requestedDays) }],
  }) as any;
const person = (login: string, response: number | null, merged = 0) =>
  ({ login, medianFirstResponseHours: response, mergedCount: merged, openPullRequests: [], activeClaims: [] }) as any;

describe('helpers', () => {
  it('puts waiting requests first, oldest request first', () => {
    const groups = groupClaims([
      claim(1, 'active', 1),
      claim(2, 'unassigned_request', 1, 2),
      claim(3, 'unassigned_request', 0, 5),
      claim(4, 'inactive', 9),
    ]);
    expect(groups.map((g) => [g.state, g.claims.map((c) => c.number)])).toEqual([
      ['unassigned_request', [3, 2]],
      ['inactive', [4]],
      ['active', [1]],
    ]);
  });

  it('sorts people both ways and keeps missing values last', () => {
    const people = [person('b', null), person('a', 5), person('c', 1)];
    const order = (descending: boolean) => sortPeople(people, { key: 'response', descending }).map((p) => p.login);
    expect(order(false)).toEqual(['c', 'a', 'b']);
    expect(order(true)).toEqual(['a', 'c', 'b']);
  });

  it('formats times', () => {
    expect(daysSince(ago(8.9), NOW)).toBe(8);
    expect([ago(0), ago(0.02), ago(1), ago(3)].map((iso) => formatAge(iso, NOW))).toEqual(['just now', '28 min ago', '24 h ago', '3 days ago']);
    expect([null, 0, 0.5, 5, 72].map(formatHours)).toEqual(['No data', '1 min', '30 min', '5 h', '3 days']);
  });

  it('asks for an override at the limit', () => {
    const policy = { maxActiveClaims: 2, claimInactiveDays: 7 };
    expect([1, 2].map((count) => needsOverride(count, policy))).toEqual([false, true]);
  });
});

describe('store', () => {
  const api = {
    getSettings: vi.fn(),
    getContributors: vi.fn(),
    getContributorPolicy: vi.fn(),
    refreshContributors: vi.fn(),
    assignClaim: vi.fn(),
  };
  const store = () => useContributorsStore.getState();
  const snapshot = (fetchedAt: string | null) => ({ contributors: [], claims: [], overlaps: [], fetchedAt, warnings: [] });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('window', { electronAPI: api });
    useContributorsStore.setState({ snapshot: null, policy: null, hasToken: null, error: null, running: {}, notes: {} });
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

  it('keeps a success note until the list was read after the action, and a refusal until the next action', async () => {
    api.assignClaim.mockResolvedValueOnce({ ok: true, message: 'Assigned' }).mockResolvedValueOnce({ ok: false, message: 'Refused' });
    const before = new Date(Date.now() - 1000).toISOString();
    await store().assign(claim(1, 'unassigned_request', 0), 'ann', false);
    await store().assign(claim(2, 'unassigned_request', 0), 'ann', true);
    expect(api.assignClaim).toHaveBeenLastCalledWith({ owner: 'me', repo: 'app', number: 2, login: 'ann', overrideLimit: true });
    store().receive(snapshot(before) as any);
    expect(Object.keys(store().notes)).toHaveLength(2);
    store().receive(snapshot(new Date(Date.now() + 1000).toISOString()) as any);
    expect(Object.values(store().notes).map((note) => note.message)).toEqual(['Refused']);
    expect(store().running).toEqual({});
  });
});
