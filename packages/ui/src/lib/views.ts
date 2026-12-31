import type { SavedView } from '@cabin/shared';
import { NO_FILTERS, type InboxFilters } from './inbox';

export const viewToFilters = (view: SavedView): InboxFilters => ({
  repository: view.repository ?? '',
  search: view.text,
  hideBots: view.hideBots,
});

export const filtersToView = (id: string, name: string, filters: InboxFilters): SavedView => ({
  id,
  name: name.trim(),
  repository: filters.repository || null,
  text: filters.search.trim(),
  hideBots: filters.hideBots,
});

const same = (a: InboxFilters, b: InboxFilters): boolean =>
  a.repository.toLowerCase() === b.repository.toLowerCase() &&
  a.search.trim().toLowerCase() === b.search.trim().toLowerCase() &&
  a.hideBots === b.hideBots;

export const matchingView = (views: SavedView[], filters: InboxFilters): SavedView | undefined =>
  views.find((view) => same(viewToFilters(view), filters));

export const hasFilters = (filters: InboxFilters): boolean => !same(filters, NO_FILTERS);
