import type { PullHistoryItem, RepoOverview } from '@cabin/shared';
import { getPeriod, type Period } from './period';
import { repoId, sameId } from './repos';

const DAY = 86_400_000;
export const HISTORY_DAYS = 365;

const byPeople = (pulls: PullHistoryItem[]): PullHistoryItem[] => pulls.filter((pull) => !pull.authorIsBot);

const mergeTimes = (pulls: PullHistoryItem[]): number[] =>
  byPeople(pulls).flatMap((pull) => (pull.mergedAt ? [Date.parse(pull.mergedAt)] : []));

const countBetween = (times: number[], start: number, end: number): number =>
  times.filter((time) => time >= start && time < end).length;

const bucket = (times: number[], start: number, end: number, count: number): number[] => {
  const size = (end - start) / count;
  return Array.from({ length: count }, (_, i) => countBetween(times, start + i * size, start + (i + 1) * size));
};

const BUCKETS = { day: 8, week: 7, month: 10, year: 12 } as const;

export interface MergedComparison {
  current: number;
  /** Up to the same point of the previous period; null when the history does not reach that far. */
  previous: number | null;
  /** Shorter than the previous line while the period is still running. */
  currentTrend: number[];
  previousTrend: number[] | null;
  topRepositories: { id: string; count: number }[];
}

export const compareMerged = (
  pulls: PullHistoryItem[],
  period: Period,
  offset: number,
  now: number
): MergedComparison => {
  const times = mergeTimes(pulls);
  const before = getPeriod(period.kind, offset + 1, now);
  const covered = before.start >= now - HISTORY_DAYS * DAY;
  const elapsed = Math.min(now, period.end) - period.start;
  const buckets = BUCKETS[period.kind];
  const reached = Math.min(buckets, Math.max(1, Math.ceil((elapsed / (period.end - period.start)) * buckets)));

  const counts = new Map<string, number>();
  for (const pull of byPeople(pulls)) {
    const merged = pull.mergedAt ? Date.parse(pull.mergedAt) : NaN;
    if (merged >= period.start && merged < period.end) {
      counts.set(repoId(pull), (counts.get(repoId(pull)) ?? 0) + 1);
    }
  }

  return {
    current: countBetween(times, period.start, period.end),
    previous: covered ? countBetween(times, before.start, Math.min(before.end, before.start + elapsed)) : null,
    currentTrend: bucket(times, period.start, period.end, buckets).slice(0, reached),
    previousTrend: covered ? bucket(times, before.start, before.end, buckets) : null,
    topRepositories: [...counts]
      .map(([id, count]) => ({ id, count }))
      .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)),
  };
};

export interface Person {
  login: string;
  avatarUrl?: string;
  firstAt: number;
  lastAt: number;
  pulls: number;
}

/** Everybody except bots and the owner, most recently active first. */
export const peopleOf = (pulls: PullHistoryItem[], viewer: string | null = null): Person[] => {
  const people = new Map<string, Person>();
  for (const pull of byPeople(pulls)) {
    if (viewer && sameId(pull.author, viewer)) continue;
    const opened = Date.parse(pull.createdAt);
    const last = Math.max(opened, pull.mergedAt ? Date.parse(pull.mergedAt) : opened);
    const key = pull.author.toLowerCase();
    const person = people.get(key);
    if (!person) {
      people.set(key, { login: pull.author, avatarUrl: pull.authorAvatarUrl, firstAt: opened, lastAt: last, pulls: 1 });
      continue;
    }
    person.pulls += 1;
    person.avatarUrl ??= pull.authorAvatarUrl;
    person.firstAt = Math.min(person.firstAt, opened);
    person.lastAt = Math.max(person.lastAt, last);
  }
  return [...people.values()].sort((a, b) => b.lastAt - a.lastAt || a.login.localeCompare(b.login));
};

export interface WeekCount {
  start: number;
  count: number;
}

const weeks = (count: number, now: number): { start: number; end: number }[] =>
  Array.from({ length: count }, (_, i) => getPeriod('week', count - 1 - i, now));

/** Merged pull requests in 7-day steps ending today, oldest first. */
export const mergedPerWeek = (pulls: PullHistoryItem[], count: number, now: number): WeekCount[] => {
  const times = mergeTimes(pulls);
  return weeks(count, now).map(({ start, end }) => ({ start, count: countBetween(times, start, end) }));
};

/** People who opened or merged something in each 7-day step, oldest first. */
export const activePerWeek = (
  pulls: PullHistoryItem[],
  count: number,
  now: number,
  viewer: string | null = null
): number[] => {
  const own = byPeople(pulls).filter((pull) => !viewer || !sameId(pull.author, viewer));
  return weeks(count, now).map(({ start, end }) => {
    const inside = (iso: string | null) => iso !== null && Date.parse(iso) >= start && Date.parse(iso) < end;
    return new Set(
      own.filter((pull) => inside(pull.createdAt) || inside(pull.mergedAt)).map((pull) => pull.author.toLowerCase())
    ).size;
  });
};

/** Share of issues that are closed, 0 to 1; null without issues. */
export const issueProgress = (repo: Pick<RepoOverview, 'openIssues' | 'closedIssues'>): number | null => {
  const total = repo.openIssues + repo.closedIssues;
  return total === 0 ? null : repo.closedIssues / total;
};

/** Round axis maximum, and how many units one stripe of a bar stands for. */
export const stripeScale = (max: number, stripes = 10): { max: number; perStripe: number } => {
  const perStripe = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((step) => step * stripes >= max) ?? Math.ceil(max / stripes);
  if (perStripe > 1) return { max: perStripe * stripes, perStripe };
  return { max: Math.max(4, Math.ceil(max / 2) * 2), perStripe: 1 };
};
