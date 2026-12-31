import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_ISSUES_PER_CHANGE, type InboxItem, type IssueItem } from '@cabin/shared';
import { isSettled, useIssuesStore, type IssueEdit } from '../src/issues-store';
import { itemKey } from '../src/lib/inbox';
import {
  MAX_SELECTED,
  NO_ISSUE_FILTERS,
  checkLimit,
  commonRequesters,
  countStages,
  coverage,
  filterChips,
  filterIssues,
  filterOptions,
  isFiltered,
  isLogin,
  labelChanges,
  matchIssueResults,
  mergeUpNext,
  nextStep,
  parseSort,
  selectRange,
  sortIssues,
  startView,
  toggleSelected,
} from '../src/lib/issues';
import { issuePath, parseIssueParams } from '../src/lib/routes';

const NOW = Date.parse('2026-12-31T20:00:00Z');
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const request = (login: string, hours: number) => ({ login, requestedAt: ago(hours), commentUrl: '', excerpt: '' });

const issue = (number: number, patch: Partial<IssueItem> = {}): IssueItem => ({
  owner: 'octo', repo: 'a', number, title: `Issue ${number}`, url: '', author: { login: 'owner' }, createdAt: ago(number),
  updatedAt: ago(1), labels: [], priority: null, assignees: [], milestone: null, commentCount: 0, linkedPullRequests: [],
  requests: [], awaitingReply: false, idleDays: null, stage: 'free', reason: '', ...patch,
});
const asked = (number: number, hours: number) => issue(number, { stage: 'needs_you', requests: [request('mira', hours)] });
const question = (number: number, hours: number) => issue(number, { stage: 'needs_you', awaitingReply: true, updatedAt: ago(hours) });
const quiet = (number: number) => issue(number, { stage: 'needs_you', assignees: [{ login: 'Ann' }], idleDays: 9 });
const pull = (number: number, nextAction: InboxItem['nextAction'], hours: number) =>
  ({ owner: 'octo', repo: 'a', number, nextAction, createdAt: ago(hours) }) as InboxItem;
const numbers = (items: IssueItem[]) => items.map((item) => item.number);

describe('filters', () => {
  const items = [
    issue(1, { labels: [{ name: 'Bug', color: '' }, { name: 'ui', color: '' }], priority: 'high' }),
    issue(2, { labels: [{ name: 'bug', color: '' }], assignees: [{ login: 'Ann' }], milestone: { number: 1, title: '1.0', dueOn: null } }),
    issue(3, { repo: 'b', requests: [request('mira', 1)] }),
  ];
  const find = (patch: Partial<typeof NO_ISSUE_FILTERS>) => numbers(filterIssues(items, { ...NO_ISSUE_FILTERS, ...patch }));

  it('combines every filter and ignores case', () => {
    expect(find({})).toEqual([1, 2, 3]);
    expect(find({ labels: ['bug'] })).toEqual([1, 2]);
    expect(find({ labels: ['bug', 'UI'] })).toEqual([1]);
    expect(find({ repository: 'OCTO/b' })).toEqual([3]);
    expect(find({ milestone: '1.0', assignee: 'ann' })).toEqual([2]);
    expect(find({ priority: 'high' })).toEqual([1]);
  });

  it('searches number, people and labels, all words at once', () => {
    expect(find({ search: '#2' })).toEqual([2]);
    expect(find({ search: '@MIRA' })).toEqual([3]);
    expect(find({ search: 'issue ui' })).toEqual([1]);
    expect(find({ search: 'issue nothing' })).toEqual([]);
  });

  it('makes one removable chip per filter, but none for the search text', () => {
    const filters = { ...NO_ISSUE_FILTERS, search: 'x', labels: ['bug', 'ui'], assignee: 'ann' };
    const chips = filterChips(filters);
    expect(chips.map((chip) => chip.text)).toEqual(['bug', 'ui', '@ann']);
    expect(chips[0].without).toEqual({ ...filters, labels: ['ui'] });
    expect(isFiltered({ ...NO_ISSUE_FILTERS, search: ' ' })).toBe(false);
    expect(isFiltered({ ...NO_ISSUE_FILTERS, search: 'x' })).toBe(true);
  });

  it('offers what the issues have, most used labels first', () => {
    const options = filterOptions([...items, issue(4, { labels: [{ name: 'ui', color: '' }] })]);
    expect(options.labels[0]).toEqual({ name: 'ui', count: 2 });
    expect(options).toMatchObject({ repositories: ['octo/a', 'octo/b'], milestones: ['1.0'], assignees: ['Ann'] });
    expect(countStages([asked(1, 1), issue(2)])).toEqual({ needs_you: 1, free: 1, in_progress: 0, in_review: 0 });
  });
});

it('opens on the first view that has issues', () => {
  expect(startView([issue(1), asked(2, 1)])).toBe('needs_you');
  expect(startView([issue(1, { stage: 'in_review' }), issue(2)])).toBe('free');
  expect(startView([])).toBe('needs_you');
});

it('offers only people who asked for every selected issue', () => {
  const first = issue(1, { requests: [request('Mira', 3), request('ann', 2)] });
  expect(commonRequesters([first])).toEqual(['Mira', 'ann']);
  expect(commonRequesters([first, asked(2, 1)])).toEqual(['Mira']);
  expect(commonRequesters([first, issue(3)])).toEqual([]);
  expect(['a-b', '-a', 'a b', ''].map(isLogin)).toEqual([true, false, false, false]);
});

describe('order', () => {
  it('sorts by priority, then by how long somebody waits', () => {
    const items = [asked(1, 5), asked(2, 9), { ...asked(3, 1), priority: 'high' as const }, { ...asked(4, 99), priority: 'low' as const }];
    expect(numbers(sortIssues(items, 'priority'))).toEqual([3, 4, 2, 1]);
    expect(numbers(sortIssues(items, 'oldest'))).toEqual([4, 2, 1, 3]);
    expect(numbers(sortIssues(items, 'newest'))).toEqual([3, 1, 2, 4]);
  });

  it('falls back when the saved order is unknown', () => {
    expect(parseSort('newest')).toBe('newest');
    expect([parseSort(null), parseSort('toString')]).toEqual(['priority', 'priority']);
  });
});

describe('next step', () => {
  it('fits the reason', () => {
    expect(nextStep(issue(1))).toBeNull();
    const several = issue(1, { stage: 'needs_you', requests: [request('b', 3), request('a', 2), request('b', 1)] });
    expect(nextStep(several)).toEqual({ type: 'assign', logins: ['b', 'a'] });
    expect(nextStep(question(1, 1))).toEqual({ type: 'reply' });
    expect(nextStep(quiet(1))).toEqual({ type: 'follow_up', logins: ['Ann'], own: false });
    expect(nextStep({ ...quiet(1), assignees: [{ login: 'Octo' }] })).toMatchObject({ own: true });
    expect(nextStep({ ...several, awaitingReply: true })).toEqual({ type: 'reply' });
    expect(nextStep({ ...quiet(1), awaitingReply: true })).toEqual({ type: 'reply' });
  });

  it('puts issues between CI approvals and reviews, and quiet assignees last', () => {
    const pulls = [pull(10, 'merge', 90), pull(11, 'review', 80), pull(12, 'approve_ci', 1), pull(13, 'draft', 99), pull(14, 'approve_ci', 2)];
    const order = mergeUpNext(pulls, [issue(1), asked(2, 3), question(3, 7), quiet(4)]);
    expect(order.map((entry) => entry.item.number)).toEqual([14, 12, 3, 2, 11, 10, 4]);
    expect(mergeUpNext([], [])).toEqual([]);
  });
});

describe('selection', () => {
  const keys = Array.from({ length: 60 }, (_, i) => `k${i}`);

  it('mirrors the limit of the main process', () => expect(MAX_SELECTED).toBe(MAX_ISSUES_PER_CHANGE));

  it('toggles and adds ranges in both directions', () => {
    expect([...toggleSelected(new Set(['k1']), 'k1')]).toEqual([]);
    expect([...selectRange(new Set(['k3']), keys, 'k3', 'k5')]).toEqual(['k3', 'k4', 'k5']);
    expect([...selectRange(new Set(['k3']), keys, 'k3', 'k1')]).toEqual(['k3', 'k2', 'k1']);
    expect([...selectRange(new Set(), keys, 'gone', 'k5')]).toEqual(['k5']);
  });

  it('stops at the limit, starting from the anchor', () => {
    const range = selectRange(new Set(), keys, 'k59', 'k0');
    expect(range.size).toBe(MAX_SELECTED);
    expect(range.has('k59')).toBe(true);
    expect(range.has('k0')).toBe(false);
    expect(toggleSelected(range, 'k0').size).toBe(MAX_SELECTED);
    expect(toggleSelected(range, 'k59').size).toBe(MAX_SELECTED - 1);
  });

  it('describes a mixed selection and builds the label changes', () => {
    const items = [quiet(1), issue(2)];
    expect(coverage(items, (item) => item.assignees.length > 0)).toBe('some');
    expect(coverage(items, () => true)).toBe('all');
    expect(labelChanges(['a'], [])).toEqual([{ type: 'add_labels', labels: ['a'] }]);
    expect(labelChanges([], [])).toEqual([]);
  });
});

describe('limit', () => {
  const policy = { maxActiveClaims: 2, claimInactiveDays: 7 };
  const ann = { login: 'ann', activeClaims: [{ owner: 'octo', repo: 'a', number: 1 }] } as any;
  const known = { contributors: [ann], issues: [] as IssueItem[], policy };

  it('counts the issues of a bulk change', () => {
    expect(checkLimit('Ann', [issue(2)], known)).toEqual({ current: 1, after: 2, max: 2, over: false });
    expect(checkLimit('ann', [issue(2), issue(3)], known)).toMatchObject({ after: 3, over: true });
    expect(checkLimit('new', [issue(2)], known)).toMatchObject({ current: 0, over: false });
  });

  it('does not count an issue twice and does not block one the person already has', () => {
    const own = quiet(1);
    expect(checkLimit('ann', [own], { ...known, issues: [own] })).toMatchObject({ current: 1, after: 1 });
    const many = [quiet(1), quiet(2), quiet(3)];
    expect(checkLimit('ann', [many[0]], { ...known, issues: many })).toMatchObject({ current: 3, over: false });
  });

  it('knows nothing before the limits are loaded', () => {
    expect(checkLimit('ann', [issue(2)], { ...known, policy: null })).toBeNull();
  });
});

it('matches results to issues and reports missing ones', () => {
  const [first, second] = matchIssueResults([issue(1), issue(2)], [{ ref: { owner: 'Octo', repo: 'A', number: 2 }, ok: true, message: 'Done' }]);
  expect(first).toMatchObject({ ok: false, ref: { number: 1 } });
  expect(second).toMatchObject({ ok: true, message: 'Done' });
});

it('builds and reads issue addresses', () => {
  expect(issuePath(issue(7))).toBe('/issues/octo/a/7');
  expect(parseIssueParams({ owner: 'octo', repo: 'a', number: '7' })).toEqual({ owner: 'octo', repo: 'a', number: 7 });
  expect(parseIssueParams({})).toBeNull();
});

describe('store', () => {
  const api = { getIssueDetail: vi.fn(), changeIssues: vi.fn() };
  const store = () => useIssuesStore.getState();
  const detail = (item: IssueItem, body: string) => ({ item, body, state: 'open', comments: [], commentsTruncated: false });
  const answer = (ok: boolean, message = '') => async (refs: any[]) => refs.map((ref) => ({ ref, ok, message }));
  const one = issue(1);
  const key = itemKey(one);

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('window', { electronAPI: api });
    useIssuesStore.setState({ snapshot: null, details: {}, results: {}, pending: {}, replies: {}, edits: {} });
  });

  it('ignores an older answer for the same issue and keeps issues apart', async () => {
    let release: (value: unknown) => void = () => {};
    api.getIssueDetail
      .mockReturnValueOnce(new Promise((resolve) => (release = resolve)))
      .mockResolvedValueOnce(detail(one, 'new'))
      .mockResolvedValueOnce(detail(issue(2), 'two'));
    const slow = store().loadDetail(one);
    await store().loadDetail(one);
    await store().loadDetail(issue(2));
    release(detail(one, 'old'));
    await slow;
    expect(store().details[key]).toMatchObject({ loading: false, data: { body: 'new' } });
    expect(store().details[itemKey(issue(2))].data?.body).toBe('two');
  });

  it('keeps a reply that failed and removes one that was sent', async () => {
    store().setReply(key, 'Hello');
    api.changeIssues.mockRejectedValueOnce(new Error('offline'));
    expect(await store().sendReply(one)).toBe(false);
    expect(store().replies[key]).toBe('Hello');
    expect(store().results[key]).toMatchObject({ ok: false, message: 'offline' });
    api.changeIssues.mockImplementationOnce(answer(true));
    expect(await store().sendReply(one)).toBe(true);
    expect(store().replies[key]).toBeUndefined();
  });

  it('sends a second change only to the issues that took the first', async () => {
    api.changeIssues
      .mockImplementationOnce(async (refs: any[]) => refs.map((ref) => ({ ref, ok: ref.number === 1, message: '' })))
      .mockImplementationOnce(answer(true));
    expect(await store().apply([one, issue(2)], labelChanges(['a'], ['b']))).toBe(false);
    expect(api.changeIssues.mock.calls[1][0]).toEqual([{ owner: 'octo', repo: 'a', number: 1 }]);
    expect(store().results[itemKey(issue(2))].ok).toBe(false);
    expect(store().pending).toEqual({});
    expect(isSettled(store().results[key], one)).toBe(true);
    expect(isSettled(store().results[key], { ...one })).toBe(false);
  });

  it('repeats an edit after a new comment, but not over a changed text', async () => {
    const edit: IssueEdit = { title: 'New', body: 'text', base: { title: one.title, body: 'old', updatedAt: one.updatedAt }, conflict: false };
    const touched = { ...one, updatedAt: ago(0) };
    store().setEdit(key, edit);
    api.changeIssues.mockImplementationOnce(answer(false)).mockImplementationOnce(answer(true));
    api.getIssueDetail.mockResolvedValue(detail(touched, 'old'));
    expect(await store().saveEdit(one)).toBe(true);
    expect(api.changeIssues.mock.calls[1][1]).toMatchObject({ type: 'edit', expectedUpdatedAt: touched.updatedAt });
    expect(store().edits[key]).toBeUndefined();

    store().setEdit(key, edit);
    api.changeIssues.mockReset().mockImplementationOnce(answer(false));
    api.getIssueDetail.mockResolvedValue(detail(touched, 'theirs'));
    expect(await store().saveEdit(one)).toBe(false);
    expect(api.changeIssues).toHaveBeenCalledTimes(1);
    expect(store().edits[key]).toMatchObject({ body: 'text', conflict: true, base: { body: 'theirs' } });
  });
});
