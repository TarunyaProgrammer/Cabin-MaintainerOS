import { expect, it } from 'vitest';
import { groupByDay } from '../src/lib/days';

const at = (year: number, month: number, day: number, hour: number) => new Date(year, month - 1, day, hour).toISOString();

it('groups by local day, newest first, and names recent days', () => {
  const now = new Date(2027, 0, 1, 9).getTime();
  const groups = groupByDay(
    [at(2027, 1, 1, 8), at(2026, 12, 31, 23), at(2026, 12, 31, 1), at(2026, 12, 20, 12)],
    (time) => time,
    now
  );
  expect(groups.map(({ label, items }) => [label, items.length])).toEqual([
    ['Today', 1],
    ['Yesterday', 2],
    ['Sunday, December 20, 2026', 1],
  ]);
});
