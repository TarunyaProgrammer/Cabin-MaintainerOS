import type { RepoOverview } from '@cabin/shared';
import { repoId } from './repos';

export const SORT_KEYS = ['manual', 'name', 'needs', 'pulls', 'issues', 'stars', 'pushed'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

type Compare = (a: RepoOverview, b: RepoOverview) => number;

/** `manual` keeps the incoming order, which already puts starred repositories first. */
export const sortRepositories = (
  repositories: RepoOverview[],
  key: SortKey,
  needsYou: ReadonlyMap<string, number>
): RepoOverview[] => {
  if (key === 'manual') return repositories;
  const needs = (repo: RepoOverview) => needsYou.get(repoId(repo).toLowerCase()) ?? 0;
  const compare: Record<Exclude<SortKey, 'manual'>, Compare> = {
    name: (a, b) => a.repo.localeCompare(b.repo),
    needs: (a, b) => needs(b) - needs(a),
    pulls: (a, b) => b.openPullRequests - a.openPullRequests,
    issues: (a, b) => b.openIssues - a.openIssues,
    stars: (a, b) => b.stars - a.stars,
    pushed: (a, b) => Date.parse(b.pushedAt) - Date.parse(a.pushedAt),
  };
  return [...repositories].sort(compare[key]);
};

export const searchRepositories = (repositories: RepoOverview[], search: string): RepoOverview[] => {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return repositories;
  return repositories.filter((repo) => {
    const text = `${repoId(repo)} ${repo.description} ${repo.language ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
};
