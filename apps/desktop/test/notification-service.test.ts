import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  diffNotifications,
  isQuietHour,
  NotificationService,
  toDesktopNotifications,
  toPlainTitle,
} from '../src/notification-service';

const T1 = '2026-06-01T10:00:00Z';
const T2 = '2026-06-01T12:00:00Z';

const item = (number: number, overrides: object = {}): any => ({
  owner: 'me',
  repo: 'app',
  number,
  title: `PR ${number}`,
  author: 'ann',
  authorIsBot: false,
  createdAt: '2026-05-01T00:00:00Z',
  headSha: 'a',
  runsAwaitingApproval: [],
  nextAction: 'review',
  ...overrides,
});
const inbox = (items: any[], fetchedAt: string | null = T1) => ({ items, fetchedAt, warnings: [] });
const people = (logins: string[], fetchedAt = T1): any => ({
  contributors: [],
  claims: [
    { owner: 'me', repo: 'app', number: 50, title: 'Bug', requests: logins.map((login) => ({ login, requestedAt: T2 })) },
  ],
  overlaps: [],
  fetchedAt,
  warnings: [],
});
const isNew = { createdAt: '2026-06-01T11:00:00Z' };
const kinds = (previous: any[], next: any[]) =>
  diffNotifications(inbox(previous), inbox(next, T2), null, null, 'me').map(({ kind }) => kind);

describe('diffNotifications', () => {
  it('treats the first snapshot as a baseline', () => {
    const next = inbox([item(1, isNew)], T2);
    expect(diffNotifications(null, next, null, people(['bob']), 'me')).toEqual([]);
    expect(diffNotifications(inbox([], null), next, undefined, undefined, 'me')).toEqual([]);
  });

  it.each<[string, any[], any[], string[]]>([
    ['nothing new', [item(1)], [item(1)], []],
    ['a new PR', [], [item(1, isNew)], ['new_pull_request']],
    ['an old PR that was missing before', [], [item(1, { nextAction: 'merge' })], []],
    ['held runs', [item(1)], [item(1, { runsAwaitingApproval: [7] })], ['ci_needs_approval']],
    ['the same held runs', [item(1, { runsAwaitingApproval: [7] })], [item(1, { runsAwaitingApproval: [7] })], []],
    ['a push', [item(1)], [item(1, { headSha: 'b' })], ['contributor_updated']],
    ['ready to merge', [item(1)], [item(1, { nextAction: 'merge' })], ['ready_to_merge']],
    ['the viewer', [], [item(1, { ...isNew, author: 'Me', nextAction: 'merge' })], []],
    ['a new bot PR', [], [item(1, { ...isNew, authorIsBot: true })], []],
    ['a ready bot PR', [], [item(1, { ...isNew, authorIsBot: true, nextAction: 'merge' })], ['ready_to_merge']],
  ])('%s', (_name, previous, next, expected) => {
    expect(kinds(previous, next)).toEqual(expected);
  });

  it('reports each new claim request once, except from bots and the viewer', () => {
    const found = diffNotifications(inbox([]), inbox([]), people(['bob']), people(['bob', 'cid', 'x[bot]', 'me'], T2), 'me');
    expect(found).toEqual([
      {
        id: `claim_requested:me/app#50:cid:${T2}`,
        kind: 'claim_requested',
        title: 'cid asks to work on: Bug',
        ref: { owner: 'me', repo: 'app', number: 50 },
        createdAt: T2,
        read: false,
      },
    ]);
  });
});

it('reduces contributor text to one plain line', () => {
  expect(toPlainTitle(' a\n\u202Eb\u0007  c ')).toBe('a b c');
  expect([...toPlainTitle('😀'.repeat(300))]).toHaveLength(140);
});

it('handles quiet hours over midnight', () => {
  const night = { from: 22, to: 8 };
  expect([21, 22, 23, 0, 7, 8].map((hour) => isQuietHour(night, hour))).toEqual([false, true, true, true, true, false]);
  expect([8, 9, 12].map((hour) => isQuietHour({ from: 9, to: 12 }, hour))).toEqual([false, true, false]);
  expect(isQuietHour({ from: 5, to: 5 }, 5)).toBe(false);
  expect(isQuietHour(null, 5)).toBe(false);
});

it('combines more than three popups', () => {
  const many = (count: number) =>
    diffNotifications(inbox([]), inbox(Array.from({ length: count }, (_, i) => item(i + 1, isNew)), T2), null, null, 'me');
  expect(toDesktopNotifications(many(3))).toHaveLength(3);
  expect(toDesktopNotifications(many(4))).toEqual([{ title: '4 updates in Cabin', body: '4 new pull requests', ref: null }]);
});

describe('NotificationService', () => {
  const documents = new Map<string, any>();
  const show = vi.fn();
  const setBadge = vi.fn();
  const onUpdated = vi.fn();
  let snoozes: any[];
  let quietHours: any;
  const create = () =>
    new NotificationService({
      db: {
        getDocument: async (key: string) => documents.get(key) ?? null,
        saveDocument: async (key: string, value: unknown) => void documents.set(key, value),
      },
      prefs: {
        getPrefs: async () => ({ desktopNotifications: ['new_pull_request'], quietHours }) as any,
        getSnoozes: async () => snoozes,
      },
      show,
      setBadge,
      onUpdated,
    });

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 5, 1, 12) });
    documents.clear();
    vi.clearAllMocks();
    snoozes = [];
    quietHours = null;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stores news once across restarts and keeps the read state', async () => {
    const service = create();
    await service.start();
    documents.set('inbox', inbox([item(1)]));
    await service.update();
    expect(await service.list()).toEqual([]);

    documents.set('inbox', inbox([item(1, { nextAction: 'merge' }), item(2, isNew)], T2));
    await service.update();
    await service.update();
    const list = await service.list();
    expect(list.map(({ kind }) => kind).sort()).toEqual(['new_pull_request', 'ready_to_merge']);
    expect(show.mock.calls).toEqual([[{ title: 'me/app#2', body: 'ann opened: PR 2', ref: list.find((n) => n.ref.number === 2)!.ref }]]);
    expect((await service.markRead([list[0].id])).map(({ read }) => read)).toEqual([true, false]);

    // The same change again after a restart, e.g. when a sync briefly missed it
    documents.set('inbox', inbox([item(1)]));
    const restarted = create();
    await restarted.start();
    documents.set('inbox', inbox([item(1, { nextAction: 'merge' }), item(2, isNew)], T2));
    await restarted.update();
    expect((await restarted.list()).map(({ read }) => read)).toEqual([true, false]);
    expect((await restarted.markRead('all')).every(({ read }) => read)).toBe(true);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('keeps the latest 200 and stays silent in quiet hours', async () => {
    quietHours = { from: 11, to: 13 };
    documents.set('inbox', inbox([]));
    const service = create();
    await service.start();
    documents.set('inbox', inbox(Array.from({ length: 250 }, (_, i) => item(i + 1, isNew)), T2));
    await service.update();
    expect(await service.list()).toHaveLength(200);
    expect(show).not.toHaveBeenCalled();
  });

  it('counts items that need the maintainer on the badge, without snoozed ones', async () => {
    documents.set('inbox', inbox([item(1), item(2, { nextAction: 'merge' }), item(3, { nextAction: 'draft' })]));
    const service = create();
    await service.start();
    snoozes = [{ owner: 'me', repo: 'app', number: 1 }];
    await service.updateBadge();
    expect(setBadge.mock.calls).toEqual([[2], [1]]);
  });
});
