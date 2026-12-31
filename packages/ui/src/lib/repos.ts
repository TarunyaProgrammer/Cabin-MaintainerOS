import type { ItemRef, RepoOverview, WorkspacePrefs } from '@cabin/shared';
import { repositoryName } from './inbox';

/** GitHub names are case-insensitive, so ids are only ever compared through this. */
export const sameId = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const includesId = (ids: readonly string[], id: string): boolean => ids.some((other) => sameId(other, id));

export const repoId = (ref: Pick<ItemRef, 'owner' | 'repo'>): string => repositoryName(ref);

type OrderPrefs = Pick<WorkspacePrefs, 'starredRepos' | 'repoOrder'>;

export const isStarred = (prefs: Pick<WorkspacePrefs, 'starredRepos'>, id: string): boolean =>
  includesId(prefs.starredRepos, id);

export const isHidden = (prefs: Pick<WorkspacePrefs, 'hiddenRepos'>, id: string): boolean =>
  includesId(prefs.hiddenRepos, id);

/** Starred first; inside each group the manual order, then the rest by latest push. */
export const orderRepositories = <T extends Pick<RepoOverview, 'owner' | 'repo' | 'pushedAt'>>(
  repositories: T[],
  prefs: OrderPrefs
): T[] => {
  const position = new Map(prefs.repoOrder.map((id, index) => [id.toLowerCase(), index]));
  const rank = (repo: T) => position.get(repoId(repo).toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
  return [...repositories].sort(
    (a, b) =>
      Number(isStarred(prefs, repoId(b))) - Number(isStarred(prefs, repoId(a))) ||
      rank(a) - rank(b) ||
      Date.parse(b.pushedAt) - Date.parse(a.pushedAt) ||
      repoId(a).localeCompare(repoId(b))
  );
};

/** Puts a reordered part of the list back into the whole; everything else keeps its place. */
export const mergeOrder = (all: string[], reordered: string[]): string[] => {
  const queue = reordered.filter((id) => includesId(all, id));
  const moving = [...queue];
  return all.map((id) => (includesId(moving, id) ? (queue.shift() ?? id) : id));
};

/** Moves one id by one place inside its group. Returns the same array when it cannot move. */
export const moveInGroup = (group: string[], id: string, delta: 1 | -1): string[] => {
  const from = group.findIndex((other) => sameId(other, id));
  const to = from + delta;
  if (from < 0 || to < 0 || to >= group.length) return group;
  const next = [...group];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
};

export const toggleId = (ids: string[], id: string): string[] =>
  includesId(ids, id) ? ids.filter((other) => !sameId(other, id)) : [...ids, id];

export type RepoFilter = 'all' | 'starred' | 'needs_me';

export const filterRepositories = <T extends Pick<RepoOverview, 'owner' | 'repo'>>(
  repositories: T[],
  filter: RepoFilter,
  prefs: Pick<WorkspacePrefs, 'starredRepos'>,
  needsYou: ReadonlyMap<string, number>
): T[] =>
  repositories.filter((repo) => {
    if (filter === 'starred') return isStarred(prefs, repoId(repo));
    if (filter === 'needs_me') return (needsYou.get(repoId(repo).toLowerCase()) ?? 0) > 0;
    return true;
  });

/** Counts per lower-case repository id. */
export const countByRepository = (items: Pick<ItemRef, 'owner' | 'repo'>[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = repoId(item).toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
};
