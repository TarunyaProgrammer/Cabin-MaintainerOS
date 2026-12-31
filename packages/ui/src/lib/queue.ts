import type { PullRequest } from '@cabin/shared';

export type SortBy = 'newest' | 'oldest' | 'alpha';

export const sortReviews = (reviews: PullRequest[], sortBy: SortBy): PullRequest[] =>
  [...reviews].sort((a, b) => {
    if (sortBy === 'alpha') return a.title.localeCompare(b.title);
    const difference = Date.parse(a.requestedDate) - Date.parse(b.requestedDate);
    return sortBy === 'oldest' ? difference : -difference;
  });

export const groupByRepository = (reviews: PullRequest[]): [string, PullRequest[]][] => {
  const groups = new Map<string, PullRequest[]>();
  for (const review of reviews) {
    groups.set(review.repositoryId, [...(groups.get(review.repositoryId) ?? []), review]);
  }
  return [...groups];
};
