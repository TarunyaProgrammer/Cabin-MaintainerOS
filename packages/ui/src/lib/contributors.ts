import type { ContributorSummary, ItemRef } from '@cabin/shared';

export type PeopleSortKey = 'login' | 'open' | 'merged' | 'claims' | 'response' | 'lastActive';
export interface PeopleSort {
  key: PeopleSortKey;
  descending: boolean;
}

export const itemKey = ({ owner, repo, number }: ItemRef): string => `${owner}/${repo}#${number}`;

export const issueUrl = ({ owner, repo, number }: ItemRef): string => `https://github.com/${owner}/${repo}/issues/${number}`;
export const pullUrl = ({ owner, repo, number }: ItemRef): string => `https://github.com/${owner}/${repo}/pull/${number}`;
export const profileUrl = (login: string): string => `https://github.com/${login}`;

const time = (iso: string): number => new Date(iso).getTime();

export const formatAge = (iso: string, now: number): string => {
  const minutes = Math.max(0, Math.floor((now - time(iso)) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / (24 * 60))} days ago`;
};

export const formatHours = (hours: number | null): string => {
  if (hours === null) return 'No data';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${Math.round(hours / 24)} days`;
};

const sortValue = (person: ContributorSummary, key: PeopleSortKey): number | string | null => {
  switch (key) {
    case 'login':
      return person.login.toLowerCase();
    case 'open':
      return person.openPullRequests.length;
    case 'merged':
      return person.mergedCount;
    case 'claims':
      return person.activeClaims.length;
    case 'response':
      return person.medianFirstResponseHours;
    case 'lastActive':
      return time(person.lastActiveAt);
  }
};

/** People without a value stay at the end in both directions. */
export const sortPeople = (people: ContributorSummary[], { key, descending }: PeopleSort): ContributorSummary[] =>
  [...people].sort((a, b) => {
    const [x, y] = [sortValue(a, key), sortValue(b, key)];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    const order = x < y ? -1 : x > y ? 1 : 0;
    return (descending ? -order : order) || a.login.localeCompare(b.login);
  });
