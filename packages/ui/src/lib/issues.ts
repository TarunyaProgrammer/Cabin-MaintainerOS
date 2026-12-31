import type {
  ActionResult,
  ContributorPolicy,
  ContributorSummary,
  InboxItem,
  IssueChange,
  IssueItem,
  IssueStage,
  ItemRef,
} from '@cabin/shared';
import { itemKey, needsMaintainer, repositoryName } from './inbox';
import { repoId, sameId } from './repos';

/** Mirrors MAX_ISSUES_PER_CHANGE of @cabin/shared, because the UI imports only types from that package. */
export const MAX_SELECTED = 50;

export const ISSUE_VIEWS: readonly { stage: IssueStage; name: string }[] = [
  { stage: 'needs_you', name: 'Needs you' },
  { stage: 'free', name: 'Free to take' },
  { stage: 'in_progress', name: 'In progress' },
  { stage: 'in_review', name: 'In review' },
];

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export interface IssueFilters {
  search: string;
  repository: string;
  /** An issue has to carry all of them. */
  labels: string[];
  milestone: string;
  priority: '' | 'high' | 'medium' | 'low';
  assignee: string;
}

export const NO_ISSUE_FILTERS: IssueFilters = {
  search: '',
  repository: '',
  labels: [],
  milestone: '',
  priority: '',
  assignee: '',
};

export const filterIssues = (items: IssueItem[], filters: IssueFilters): IssueItem[] => {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (filters.repository && !sameId(repoId(item), filters.repository)) return false;
    if (filters.priority && item.priority !== filters.priority) return false;
    if (filters.milestone && item.milestone?.title !== filters.milestone) return false;
    if (filters.assignee && !item.assignees.some((person) => sameId(person.login, filters.assignee))) return false;
    if (!filters.labels.every((name) => hasLabel(item, name))) return false;
    if (words.length === 0) return true;
    const text = [
      item.title,
      repositoryName(item),
      `#${item.number}`,
      ...[item.author, ...item.assignees, ...item.requests].map((person) => `@${person.login}`),
      ...item.labels.map((label) => label.name),
    ]
      .join(' ')
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
};

export interface FilterChip {
  id: string;
  text: string;
  /** The filters without this one. */
  without: IssueFilters;
}

const PRIORITY_NAMES = { high: 'High priority', medium: 'Medium priority', low: 'Low priority' };

/** Everything the filter menu set. The search text stays in its own box. */
export const filterChips = (filters: IssueFilters): FilterChip[] => {
  const chips: FilterChip[] = [];
  const add = (id: string, text: string, patch: Partial<IssueFilters>) =>
    chips.push({ id, text, without: { ...filters, ...patch } });
  if (filters.repository) add('repository', filters.repository.split('/')[1] ?? filters.repository, { repository: '' });
  if (filters.priority) add('priority', PRIORITY_NAMES[filters.priority], { priority: '' });
  for (const name of filters.labels) {
    add(`label:${name}`, name, { labels: filters.labels.filter((other) => other !== name) });
  }
  if (filters.milestone) add('milestone', filters.milestone, { milestone: '' });
  if (filters.assignee) add('assignee', `@${filters.assignee}`, { assignee: '' });
  return chips;
};

export const isFiltered = (filters: IssueFilters): boolean =>
  filters.search.trim() !== '' || filterChips(filters).length > 0;

/** What the loaded issues offer to filter by. Labels come with the most used first. */
export const filterOptions = (items: IssueItem[]) => {
  const labels = new Map<string, number>();
  for (const item of items) {
    for (const { name } of item.labels) labels.set(name, (labels.get(name) ?? 0) + 1);
  }
  const unique = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b));
  return {
    repositories: unique(items.map(repositoryName)),
    milestones: unique(items.flatMap((item) => (item.milestone ? [item.milestone.title] : []))),
    assignees: unique(items.flatMap((item) => item.assignees.map((person) => person.login))),
    labels: [...labels]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
};

export const countStages = (items: IssueItem[]): Record<IssueStage, number> => {
  const counts: Record<IssueStage, number> = { needs_you: 0, free: 0, in_progress: 0, in_review: 0 };
  for (const item of items) counts[item.stage]++;
  return counts;
};

/** Where the page opens: what needs the user, otherwise the first view that has something in it. */
export const startView = (items: IssueItem[]): IssueStage => {
  const counts = countStages(items);
  return ISSUE_VIEWS.find(({ stage }) => counts[stage] > 0)?.stage ?? 'needs_you';
};

// ---------------------------------------------------------------------------
// Order
// ---------------------------------------------------------------------------

export type IssueSort = 'priority' | 'oldest' | 'newest' | 'updated';

export const SORT_NAMES: Record<IssueSort, string> = {
  priority: 'Priority, then oldest',
  oldest: 'Oldest first',
  newest: 'Newest first',
  updated: 'Recently updated',
};

export const parseSort = (value: string | null): IssueSort =>
  value !== null && Object.hasOwn(SORT_NAMES, value) ? (value as IssueSort) : 'priority';

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };
const priorityRank = (item: IssueItem): number => (item.priority ? PRIORITY_RANK[item.priority] : 3);

/** Since when somebody waits for the user. For all other issues: since it was opened. */
export const waitingSince = (item: IssueItem): number => {
  if (item.stage !== 'needs_you') return Date.parse(item.createdAt);
  const request = item.assignees.length === 0 && !item.awaitingReply ? item.requests[0] : undefined;
  return Date.parse(request?.requestedAt ?? item.updatedAt);
};

export const sortIssues = (items: IssueItem[], sort: IssueSort): IssueItem[] => {
  const compare: Record<IssueSort, (a: IssueItem, b: IssueItem) => number> = {
    priority: (a, b) => priorityRank(a) - priorityRank(b) || waitingSince(a) - waitingSince(b),
    oldest: (a, b) => waitingSince(a) - waitingSince(b),
    newest: (a, b) => waitingSince(b) - waitingSince(a),
    updated: (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  };
  return [...items].sort((a, b) => compare[sort](a, b) || itemKey(a).localeCompare(itemKey(b)));
};

// ---------------------------------------------------------------------------
// What to do with an issue
// ---------------------------------------------------------------------------

export type IssueNextStep =
  | { type: 'assign'; logins: string[] }
  | { type: 'reply' }
  | { type: 'follow_up'; logins: string[]; /** Only the owner is assigned, so there is nobody to ask. */ own: boolean };

/** The one action that answers why an issue needs the user. */
export const nextStep = (item: IssueItem): IssueNextStep | null => {
  if (item.stage !== 'needs_you') return null;
  if (item.awaitingReply) return { type: 'reply' };
  if (item.assignees.length > 0) {
    const logins = item.assignees.map((person) => person.login);
    return { type: 'follow_up', logins, own: logins.every((login) => sameId(login, item.owner)) };
  }
  if (item.requests.length === 0) return { type: 'reply' };
  return { type: 'assign', logins: [...new Set(item.requests.map((request) => request.login))] };
};

export const followUpDraft = (logins: string[]): string =>
  `Hi ${logins.map((login) => `@${login}`).join(', ')}, are you still working on this? If you are busy, that is fine: tell me and I will free it for someone else.`;

/** People who asked for every one of the issues, so one of them can take all. */
export const commonRequesters = (items: IssueItem[]): string[] =>
  [...new Set((items[0]?.requests ?? []).map((request) => request.login))].filter((login) =>
    items.every((item) => item.requests.some((request) => sameId(request.login, login)))
  );

export const isLogin = (text: string): boolean => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(text);

export const hasLabel = (item: Pick<IssueItem, 'labels'>, name: string): boolean =>
  item.labels.some((label) => sameId(label.name, name));

export type Coverage = 'all' | 'some' | 'none';

/** How many of the issues match, for a checkbox that stands for several issues. */
export const coverage = (items: IssueItem[], matches: (item: IssueItem) => boolean): Coverage => {
  const count = items.filter(matches).length;
  return count === 0 ? 'none' : count === items.length ? 'all' : 'some';
};

/** Changes that lead from the labels an issue list has to the ones that were ticked. */
export const labelChanges = (add: string[], remove: string[]): IssueChange[] => [
  ...(add.length > 0 ? [{ type: 'add_labels' as const, labels: add }] : []),
  ...(remove.length > 0 ? [{ type: 'remove_labels' as const, labels: remove }] : []),
];

export interface LimitCheck {
  /** Issues the person has now. */
  current: number;
  /** Issues they would have afterwards. */
  after: number;
  max: number;
  over: boolean;
}

/** Null until the limit is known; the main process checks it again in any case. */
export const checkLimit = (
  login: string,
  assigning: IssueItem[],
  known: { contributors: ContributorSummary[]; issues: IssueItem[]; policy: ContributorPolicy | null }
): LimitCheck | null => {
  if (!known.policy) return null;
  const isAssigned = (item: IssueItem) => item.assignees.some((person) => sameId(person.login, login));
  const claims = known.contributors.find((person) => sameId(person.login, login))?.activeClaims ?? [];
  // The two lists are read at different times, so an issue in either of them counts.
  const current = new Set([...claims, ...known.issues.filter(isAssigned)].map(itemKey));
  const after = new Set([...current, ...assigning.map(itemKey)]).size;
  const max = known.policy.maxActiveClaims;
  return { current: current.size, after, max, over: after > current.size && after > max };
};

/** One result per issue, including issues the answer left out. */
export const matchIssueResults = (items: ItemRef[], results: ActionResult[]): ActionResult[] => {
  const byKey = new Map(results.map((result) => [itemKey(result.ref), result]));
  return items.map(
    ({ owner, repo, number }) =>
      byKey.get(itemKey({ owner, repo, number })) ?? {
        ref: { owner, repo, number },
        ok: false,
        message: 'No result was returned. Check the issue on GitHub.',
      }
  );
};

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

export const toggleSelected = (selected: ReadonlySet<string>, key: string): Set<string> => {
  const next = new Set(selected);
  if (!next.delete(key) && next.size < MAX_SELECTED) next.add(key);
  return next;
};

/** Adds everything between the last clicked row and this one, as far as the limit allows. */
export const selectRange = (
  selected: ReadonlySet<string>,
  visible: string[],
  anchor: string | null,
  key: string
): Set<string> => {
  const to = visible.indexOf(key);
  const from = anchor === null ? to : visible.indexOf(anchor);
  const next = new Set(selected);
  if (to < 0) return next;
  const start = from < 0 ? to : from;
  const range = visible.slice(Math.min(start, to), Math.max(start, to) + 1);
  // From the anchor outwards, so a cut range still starts where the user started.
  for (const other of start > to ? range.reverse() : range) {
    if (next.size >= MAX_SELECTED) break;
    next.add(other);
  }
  return next;
};

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export type UpNextEntry = { kind: 'pull'; item: InboxItem } | { kind: 'issue'; item: IssueItem };

const upNextRank = (entry: UpNextEntry): number => {
  if (entry.kind === 'issue') return nextStep(entry.item)?.type === 'follow_up' ? 4 : 1;
  return { approve_ci: 0, review: 2, merge: 3 }[entry.item.nextAction as 'approve_ci' | 'review' | 'merge'];
};

const upNextSince = (entry: UpNextEntry): number =>
  entry.kind === 'issue' ? waitingSince(entry.item) : Date.parse(entry.item.createdAt);

/**
 * Blocked contributors first: CI approvals, then requests and questions on issues, reviews and merges.
 * Quiet assignees come last, because nobody waits for an answer there. Oldest first in each group.
 */
export const mergeUpNext = (pulls: InboxItem[], issues: IssueItem[]): UpNextEntry[] =>
  [
    ...pulls.filter((item) => needsMaintainer(item.nextAction)).map((item) => ({ kind: 'pull' as const, item })),
    ...issues.filter((item) => item.stage === 'needs_you').map((item) => ({ kind: 'issue' as const, item })),
  ].sort(
    (a, b) =>
      upNextRank(a) - upNextRank(b) ||
      upNextSince(a) - upNextSince(b) ||
      itemKey(a.item).localeCompare(itemKey(b.item))
  );
