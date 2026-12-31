import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxItem, PullHistoryItem, RepoOverview, Snooze, WorkspaceOverview, WorkspacePrefs } from '@cabin/shared';
import { addRecent, parseRecent } from '../src/lib/commands';
import { smoothPath, toPoints } from '../src/lib/curve';
import { fuzzyRank, fuzzyScore } from '../src/lib/fuzzy';
import { groupItems } from '../src/lib/inbox';
import { getPeriod, suggestPeriodKind } from '../src/lib/period';
import { sortRepositories } from '../src/lib/repo-table';
import { filterRepositories, mergeOrder, moveInGroup, orderRepositories, repoId, toggleId } from '../src/lib/repos';
import { pickUpNext, snoozePresets, splitSnoozed, toLocalInput } from '../src/lib/snooze';
import { activePerWeek, compareMerged, issueProgress, mergedPerWeek, peopleOf, stripeScale } from '../src/lib/stats';
import { layoutCapsules, packLanes, pullLabel, shareLanes } from '../src/lib/timeline';
import { filtersToView, hasFilters, matchingView, viewToFilters } from '../src/lib/views';
import { useCabinStore } from '../src/store';
import { EMPTY_PREFS, useWorkspaceStore } from '../src/workspace-store';

// Local time, a Thursday.
const NOW = new Date(2026, 11, 31, 20, 0).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const repo = (name: string, patch: Partial<RepoOverview> = {}): RepoOverview => ({
  owner: 'octo', repo: name, description: '', url: '', isPrivate: false, isFork: false, language: null,
  stars: 0, forks: 0, openIssues: 0, closedIssues: 0, openPullRequests: 0, pushedAt: '2026-01-01T00:00:00Z', ...patch,
});

const pull = (number: number, patch: Partial<PullHistoryItem> = {}): PullHistoryItem => ({
  owner: 'octo', repo: 'a', number, title: `Change ${number}`, url: '', author: 'mira', authorIsBot: false,
  createdAt: ago(2 * HOUR), closedAt: null, mergedAt: null, ...patch,
});
const merged = (number: number, at: number, patch: Partial<PullHistoryItem> = {}) =>
  pull(number, { createdAt: ago(at + HOUR), closedAt: ago(at), mergedAt: ago(at), ...patch });

const item = (number: number, patch: Partial<InboxItem> = {}): InboxItem => ({
  owner: 'octo', repo: 'a', number, title: '', url: '', author: 'mira', authorIsBot: false, isFirstTimeContributor: false,
  isDraft: false, createdAt: ago(number * HOUR), updatedAt: ago(0), labels: [], assignees: [], additions: 1, deletions: 1,
  changedFileCount: 1, files: [], filesTruncated: false, sensitiveFiles: [], headSha: 'a'.repeat(40), baseRef: 'main',
  ciStatus: 'passed', runsAwaitingApproval: [], mergeable: 'mergeable', reviewDecision: 'none', closingIssues: [],
  nextAction: 'review', nextActionReason: '', ...patch,
});

describe('repository order', () => {
  const repos = [repo('a', { pushedAt: '2026-01-03T00:00:00Z' }), repo('b', { pushedAt: '2026-01-02T00:00:00Z' }), repo('c'), repo('d', { pushedAt: '2026-01-04T00:00:00Z' })];

  it('puts starred first, then the manual order, then the latest push', () => {
    const ordered = orderRepositories(repos, { starredRepos: ['OCTO/c'], repoOrder: ['octo/b'] });
    expect(ordered.map((r) => r.repo)).toEqual(['c', 'b', 'd', 'a']);
  });

  it('keeps hidden and filtered-out repositories in place when the visible ones move', () => {
    expect(mergeOrder(['a', 'hidden', 'b', 'c'], ['c', 'a', 'b'])).toEqual(['c', 'hidden', 'a', 'b']);
    expect(mergeOrder(['a', 'b'], ['gone', 'b', 'a'])).toEqual(['b', 'a']);
  });

  it('moves inside a group and stops at its ends', () => {
    const group = ['a', 'b', 'c'];
    expect(moveInGroup(group, 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveInGroup(group, 'a', -1)).toBe(group);
    expect(moveInGroup(group, 'x', 1)).toBe(group);
  });

  it('toggles without regard to case, filters and sorts', () => {
    expect(toggleId(['Octo/A'], 'octo/a')).toEqual([]);
    const needs = new Map([['octo/b', 2]]);
    expect(filterRepositories(repos, 'needs_me', EMPTY_PREFS, needs).map((r) => r.repo)).toEqual(['b']);
    expect(sortRepositories(repos, 'needs', needs)[0].repo).toBe('b');
    expect(sortRepositories(repos, 'manual', needs)).toBe(repos);
  });
});

describe('periods', () => {
  it('ends with today and steps back whole periods', () => {
    const week = getPeriod('week', 0, NOW);
    expect(new Date(week.end)).toEqual(new Date(2027, 0, 1));
    expect(week.ticks).toHaveLength(7);
    expect(getPeriod('week', 1, NOW).end).toBe(week.start);
    expect(getPeriod('month', 1, NOW).end).toBe(getPeriod('month', 0, NOW).start);
    const year = getPeriod('year', 0, NOW);
    expect(new Date(year.start)).toEqual(new Date(2026, 0, 1));
    expect(getPeriod('year', 1, NOW).end).toBe(year.start);
  });

  it('suggests the shortest period with enough in it', () => {
    expect(suggestPeriodKind([1, 2, 3].map((h) => NOW - h * HOUR), NOW)).toBe('day');
    expect(suggestPeriodKind([1, 30, 50].map((h) => NOW - h * HOUR), NOW)).toBe('week');
    expect(suggestPeriodKind([], NOW)).toBe('month');
  });
});

describe('merged comparison', () => {
  it('compares with the same point of the previous period and leaves out bots', () => {
    const pulls = [
      merged(1, HOUR),
      merged(2, 2 * HOUR, { repo: 'b' }),
      merged(3, 3 * HOUR, { repo: 'b' }),
      merged(4, HOUR, { authorIsBot: true }),
      merged(5, 25 * HOUR),
      merged(6, 21 * HOUR), // yesterday, but later than the time of day it is now
    ];
    const result = compareMerged(pulls, getPeriod('day', 0, NOW), 0, NOW);
    expect(result.current).toBe(3);
    expect(result.previous).toBe(1);
    expect(result.topRepositories).toEqual([{ id: 'octo/b', count: 2 }, { id: 'octo/a', count: 1 }]);
    expect(result.currentTrend).toHaveLength(7);
    expect(result.previousTrend).toHaveLength(8);
  });

  it('does not compare beyond the history', () => {
    const result = compareMerged([], getPeriod('year', 0, NOW), 0, NOW);
    expect(result).toMatchObject({ current: 0, previous: null, previousTrend: null });
  });
});

describe('people and bars', () => {
  it('counts people without bots and the owner', () => {
    const pulls = [pull(1), merged(2, 40 * DAY, { author: 'Mira' }), pull(3, { author: 'owner' }), pull(4, { author: 'x[bot]', authorIsBot: true })];
    const people = peopleOf(pulls, 'Owner');
    expect(people).toHaveLength(1);
    expect(people[0].pulls).toBe(2);
    expect(people[0].firstAt).toBe(NOW - 40 * DAY - HOUR);
    expect(activePerWeek(pulls, 2, NOW, 'owner')).toEqual([0, 1]);
  });

  it('builds weeks, progress and a readable scale', () => {
    expect(mergedPerWeek([merged(1, HOUR), merged(2, 8 * DAY)], 2, NOW).map((w) => w.count)).toEqual([1, 1]);
    expect(issueProgress({ openIssues: 0, closedIssues: 0 })).toBeNull();
    expect(issueProgress({ openIssues: 1, closedIssues: 3 })).toBe(0.75);
    expect(stripeScale(0)).toEqual({ max: 4, perStripe: 1 });
    expect(stripeScale(7)).toEqual({ max: 8, perStripe: 1 });
    expect(stripeScale(37)).toEqual({ max: 50, perStripe: 5 });
  });

  it('draws curves that stay inside their values', () => {
    expect(smoothPath([])).toBe('');
    const path = smoothPath(toPoints([0, 0, 5, 0], 4, 90, 50, 5));
    const ys = [...path.matchAll(/,(-?[\d.]+)/g)].map((m) => Number(m[1]));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...ys)).toBeLessThanOrEqual(50);
  });
});

describe('timeline', () => {
  it('reuses a free lane and stacks what overlaps', () => {
    expect(packLanes([{ left: 0, right: 10 }, { left: 5, right: 15 }, { left: 12, right: 20 }], 0)).toEqual([0, 1, 0]);
    expect(packLanes([{ left: 0, right: 10 }, { left: 12, right: 20 }], 5)).toEqual([0, 1]);
  });

  it('shares the lanes that fit', () => {
    expect(shareLanes([5, 1, 1], 5)).toEqual([3, 1, 1]);
    expect(shareLanes([2, 2], 10)).toEqual([2, 2]);
    expect(shareLanes([3, 3], 1)).toEqual([1, 1]);
  });

  it('keeps every capsule on the plot and puts open ones first', () => {
    const pulls = [
      pull(1, { createdAt: ago(3 * DAY) }),
      merged(2, 60_000),
      pull(3, { createdAt: ago(9 * DAY), closedAt: ago(8 * DAY) }),
    ];
    const capsules = layoutCapsules(pulls, getPeriod('week', 0, NOW), 700, NOW);
    expect(capsules.map((c) => c.pull.number)).toEqual([1, 2]);
    expect(capsules[0]).toMatchObject({ state: 'open', lane: 0, label: 'open 3 days', startsEarlier: false });
    for (const c of capsules) {
      expect(c.left).toBeGreaterThanOrEqual(0);
      expect(c.left + c.width).toBeLessThanOrEqual(700);
      expect(c.width).toBeGreaterThanOrEqual(28);
    }
    expect(layoutCapsules(pulls, getPeriod('week', 0, NOW), 0, NOW)).toEqual([]);
  });

  it('words the state', () => {
    expect(pullLabel(merged(1, DAY), NOW)).toBe('merged in 1 hour');
    expect(pullLabel(pull(1, { createdAt: ago(4 * DAY), closedAt: ago(2 * DAY) }), NOW)).toBe('closed in 2 days');
  });
});

describe('fuzzy search', () => {
  const rank = (texts: string[], query: string, recent: string[] = []) =>
    fuzzyRank(texts, query, (text) => ({ id: text, text }), recent);

  it('prefers whole words, accepts letters in order and rejects the rest', () => {
    expect(rank(['my-inbox', 'Inbox', 'index'], 'inb')).toEqual(['Inbox', 'my-inbox']);
    expect(rank(['octo/Dynamic_Island', 'octo/other'], 'dyis')).toEqual(['octo/Dynamic_Island']);
    expect(fuzzyScore('xyz', 'Inbox')).toBeNull();
  });

  it('shows recent entries first without a query', () => {
    expect(rank(['a', 'b', 'c'], '', ['c'])).toEqual(['c', 'a', 'b']);
    expect(addRecent(['a', 'b'], 'b')).toEqual(['b', 'a']);
    expect(parseRecent('{broken')).toEqual([]);
  });
});

describe('snooze', () => {
  const snooze = (number: number, patch: Partial<Snooze> = {}): Snooze => ({
    owner: 'OCTO', repo: 'a', number, until: new Date(NOW + HOUR).toISOString(), headSha: 'a'.repeat(40), ...patch,
  });

  it('hides an item until the time passes or its commit changes', () => {
    const items = [item(1), item(2), item(3), item(4)];
    const { active, snoozed } = splitSnoozed(
      items,
      [snooze(1), snooze(2, { until: ago(1) }), snooze(3, { headSha: 'b'.repeat(40) }), snooze(4, { headSha: null })],
      NOW
    );
    expect(active.map((i) => i.number)).toEqual([2, 3]);
    expect(snoozed.map((s) => s.item.number)).toEqual([1, 4]);
  });

  it('offers sensible times', () => {
    const [later, tomorrow, week] = snoozePresets(NOW);
    expect(later.until.getHours()).toBe(23);
    expect(toLocalInput(tomorrow.until)).toBe('2027-01-01T09:00');
    expect(toLocalInput(week.until)).toBe('2027-01-04T09:00');
    expect(snoozePresets(NOW + 2 * HOUR).map((p) => p.id)).toEqual(['tomorrow', 'next_week']);
    const monday = new Date(2027, 0, 4, 12).getTime();
    expect(toLocalInput(snoozePresets(monday)[2].until)).toBe('2027-01-11T09:00');
  });

  it('picks CI approvals first, then the oldest', () => {
    const items = [item(9), item(1, { nextAction: 'approve_ci' }), item(2, { nextAction: 'approve_ci' }), item(50, { nextAction: 'draft' })];
    expect(pickUpNext(items)?.number).toBe(2);
    expect(pickUpNext([items[3]])).toBeNull();
  });

  it('groups starred repositories first', () => {
    const [section] = groupItems([item(9), item(1, { repo: 'b' })], (i) => i.repo === 'b');
    expect(section.items.map((i) => i.number)).toEqual([1, 9]);
  });
});

describe('saved views', () => {
  it('round-trips and finds the active one', () => {
    const filters = { repository: 'octo/a', search: 'fix ', hideBots: true };
    const view = filtersToView('1', ' Mine ', filters);
    expect(view.name).toBe('Mine');
    expect(matchingView([view], filters)).toBe(view);
    expect(viewToFilters({ ...view, repository: null }).repository).toBe('');
    expect(hasFilters({ repository: '', search: '  ', hideBots: false })).toBe(false);
  });
});

describe('workspace store', () => {
  let stored: WorkspacePrefs;
  const savePrefs = vi.fn();

  beforeEach(async () => {
    stored = EMPTY_PREFS;
    savePrefs.mockReset().mockImplementation(async (update: Partial<WorkspacePrefs>) => (stored = { ...stored, ...update }));
    vi.stubGlobal('window', {
      electronAPI: {
        savePrefs,
        getPrefs: async () => EMPTY_PREFS,
        getWorkspace: async (): Promise<WorkspaceOverview> => ({
          viewer: null, repositories: ['a', 'b', 'c'].map((name) => repo(name)), pullHistory: [], historyTruncated: false, fetchedAt: ago(0), warnings: [],
        }),
        getSnoozes: async () => [],
        getNotes: async () => [],
        getNotifications: async () => [],
      },
    });
    useCabinStore.setState({ error: null, errorSource: null });
    useWorkspaceStore.setState({ overview: null });
    await useWorkspaceStore.getState().loadCached();
  });

  const prefs = () => useWorkspaceStore.getState().prefs;

  it('shows a change before it is saved', async () => {
    const saving = useWorkspaceStore.getState().toggleStar('octo/b');
    expect(prefs().starredRepos).toEqual(['octo/b']);
    expect(await saving).toBe(true);
    expect(stored.starredRepos).toEqual(['octo/b']);
  });

  it('undoes only the change that failed', async () => {
    savePrefs.mockRejectedValueOnce(new Error('database is locked'));
    const first = useWorkspaceStore.getState().toggleStar('octo/a');
    const second = useWorkspaceStore.getState().toggleStar('octo/b');
    expect(prefs().starredRepos).toEqual(['octo/a', 'octo/b']);
    expect(await first).toBe(false);
    expect(useCabinStore.getState().error).toBe('database is locked');
    await second;
    expect(prefs().starredRepos).toEqual(['octo/b']);
    expect(stored.starredRepos).toEqual(['octo/b']);
  });

  it('saves a complete order and keeps repositories it does not know', async () => {
    await useWorkspaceStore.getState().updatePrefs(() => ({ repoOrder: ['octo/gone'] }));
    await useWorkspaceStore.getState().reorder(['octo/c', 'octo/a']);
    expect(stored.repoOrder).toEqual(['octo/c', 'octo/b', 'octo/a', 'octo/gone']);
    expect(orderRepositories(useWorkspaceStore.getState().overview!.repositories, prefs()).map(repoId)[0]).toBe('octo/c');
  });
});
