import { expect, it } from 'vitest';
import type { AppNotification } from '@cabin/shared';
import { formatSince, groupActivity, pageOf } from '../src/lib/activity';

const SINCE = '2026-06-10T08:00:00Z';
const note = (id: string, repo: string, hour: number, overrides: Partial<AppNotification> = {}): AppNotification => ({
  id,
  kind: 'new_comment',
  title: id,
  ref: { owner: 'me', repo, number: 1 },
  createdAt: `2026-06-10T${String(hour).padStart(2, '0')}:00:00Z`,
  read: false,
  ...overrides,
});
const ids = (notifications: AppNotification[]) =>
  groupActivity(notifications, SINCE).map(({ repository, items }) => [repository, items.map(({ id }) => id)]);

it('puts what needs a reply first, then groups by repository with the latest news first', () => {
  expect(
    ids([note('a', 'app', 9), note('b', 'lib', 11), note('c', 'app', 10), note('ask', 'app', 9, { needsReply: true })])
  ).toEqual([
    [null, ['ask']],
    ['me/lib', ['b']],
    ['me/app', ['c', 'a']],
  ]);
});

it('leaves out what was read or already known, and keeps late finds and entries of older versions', () => {
  expect(
    ids([
      note('read', 'app', 9, { read: true }),
      note('known', 'app', 7),
      note('late find', 'app', 7, { foundAt: '2026-06-10T09:00:00Z' }),
      note('older version', 'app', 9, { kind: 'new_pull_request' }),
    ])
  ).toEqual([['me/app', ['older version', 'late find']]]);
  expect(ids([])).toEqual([]);
});

it('links only to pages of the same repository', () => {
  expect(pageOf(note('a', 'app', 9, { url: 'https://github.com/me/app/issues/1#issuecomment-2' }))).toBe('/issues/1#issuecomment-2');
  expect(pageOf(note('a', 'app', 9, { url: 'https://github.com/me/app-two/issues/1' }))).toBeNull();
  expect(pageOf(note('a', 'app', 9))).toBeNull();
});

it('names the day only when it was not today', () => {
  const now = new Date(2026, 5, 10, 12).getTime();
  const today = formatSince(new Date(2026, 5, 10, 8).toISOString(), now);
  expect(formatSince(new Date(2026, 5, 9, 8).toISOString(), now)).toMatch(new RegExp(`.+, ${today}$`));
});
