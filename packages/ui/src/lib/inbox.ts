import type { ActionResult, InboxItem, ItemRef, MergeMethod, NextAction, PinnedPullRef, ReviewRequest } from '@cabin/shared';

export const SECTION_ORDER: readonly NextAction[] = [
  'approve_ci',
  'review',
  'merge',
  'waiting_on_ci',
  'waiting_on_contributor',
  'draft',
];

const NEEDS_MAINTAINER: ReadonlySet<NextAction> = new Set<NextAction>(['approve_ci', 'review', 'merge']);

export const needsMaintainer = (action: NextAction): boolean => NEEDS_MAINTAINER.has(action);

export const countNeedsMaintainer = (items: Pick<InboxItem, 'nextAction'>[]): number =>
  items.filter((item) => needsMaintainer(item.nextAction)).length;

export const repositoryName = (ref: Pick<ItemRef, 'owner' | 'repo'>): string => `${ref.owner}/${ref.repo}`;

/** GitHub owner and repository names are case-insensitive. */
export const itemKey = (ref: ItemRef): string => `${repositoryName(ref)}#${ref.number}`.toLowerCase();

/** Changes with every push, so a selection never carries over to commits nobody looked at. */
export const pinnedKey = (item: InboxItem): string => `${itemKey(item)}@${item.headSha}`;

export const toPinnedRef = (item: InboxItem): PinnedPullRef => ({
  owner: item.owner,
  repo: item.repo,
  number: item.number,
  expectedHeadSha: item.headSha,
});

export const toReviewRequest = ({ owner, repo, number, title, author }: InboxItem): ReviewRequest => ({
  ref: { owner, repo, number },
  title,
  author,
});

// Both limits mirror packages/github/src/inbox*.ts, which enforces them.
const DEPENDENCY_BOTS = ['dependabot[bot]', 'renovate[bot]'];
export const MAX_BATCH_MERGES = 25;

/** Batch merging has no "merge without checks" override, so only updates with passed checks qualify. */
export const isBatchMergeable = (item: InboxItem): boolean =>
  DEPENDENCY_BOTS.includes(item.author.toLowerCase()) && item.nextAction === 'merge' && item.ciStatus === 'passed';

export interface InboxFilters {
  repository: string;
  search: string;
  hideBots: boolean;
}

export const NO_FILTERS: InboxFilters = { repository: '', search: '', hideBots: false };

export const filterItems = (items: InboxItem[], filters: InboxFilters): InboxItem[] => {
  const repository = filters.repository.toLowerCase();
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (filters.hideBots && item.authorIsBot) return false;
    if (repository && repositoryName(item).toLowerCase() !== repository) return false;
    const text = [item.title, repositoryName(item), `#${item.number}`, `@${item.author}`, ...item.labels]
      .join(' ')
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
};

/**
 * What the row has to add to its section. "2 workflow runs need your approval" under "Approve CI", or
 * "CI passed" under "Merge", would only repeat it.
 */
export const rowNote = (item: InboxItem): string | null => {
  const isRoutine =
    !item.filesTruncated &&
    ((item.nextAction === 'approve_ci' && item.sensitiveFiles.length === 0) ||
      (item.nextAction === 'merge' && item.ciStatus === 'passed' && item.reviewDecision !== 'review_required') ||
      (item.nextAction === 'review' && item.ciStatus === 'passed' && item.nextActionReason.startsWith('Ready for your review')));
  return isRoutine ? null : item.nextActionReason;
};

export interface InboxSection {
  action: NextAction;
  items: InboxItem[];
}

/**
 * Non-empty sections in display order. Inside one: starred repositories, then the longest waiting;
 * batchable dependency updates come last.
 */
export const groupItems = (
  items: InboxItem[],
  isStarredItem: (item: InboxItem) => boolean = () => false
): InboxSection[] =>
  SECTION_ORDER.map((action) => ({
    action,
    items: items
      .filter((item) => item.nextAction === action)
      .sort(
        (a, b) =>
          Number(isBatchMergeable(a)) - Number(isBatchMergeable(b)) ||
          Number(isStarredItem(b)) - Number(isStarredItem(a)) ||
          Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
          itemKey(a).localeCompare(itemKey(b))
      ),
  })).filter((section) => section.items.length > 0);

export const repositoriesOf = (items: InboxItem[]): string[] =>
  [...new Set(items.map(repositoryName))].sort((a, b) => a.localeCompare(b));

/**
 * Next selected key for a move through the visible rows. When the selected row has gone,
 * `lastIndex` keeps the position in the list.
 */
export const moveSelection = (
  keys: string[],
  selected: string | null,
  delta: 1 | -1,
  lastIndex = -1
): string | null => {
  if (keys.length === 0) return null;
  const current = selected === null ? -1 : keys.indexOf(selected);
  let next: number;
  if (current >= 0) next = current + delta;
  else if (selected !== null && lastIndex >= 0) next = delta === 1 ? lastIndex : lastIndex - 1;
  else next = 0;
  return keys[Math.min(Math.max(next, 0), keys.length - 1)];
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const relativeAge = (iso: string, now: number): string => {
  const elapsed = now - Date.parse(iso);
  if (Number.isNaN(elapsed)) return 'unknown';
  if (elapsed < MINUTE) return 'just now';
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`;
  const days = Math.floor(elapsed / DAY);
  if (days < 60) return days === 1 ? '1 day ago' : `${days} days ago`;
  if (days < 730) return `${Math.floor(days / 30.44)} months ago`;
  return `${Math.floor(days / 365.25)} years ago`;
};

/** Makes invisible and direction-changing characters visible, so a path cannot pose as another one. */
export const revealHiddenCharacters = (text: string): string =>
  text.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (char) => `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`
  );

export const MERGE_METHODS: readonly MergeMethod[] = ['squash', 'merge', 'rebase'];

export const parseMergeMethod = (value: unknown): MergeMethod =>
  MERGE_METHODS.find((method) => method === value) ?? 'squash';

/** One result per requested item, including items the response left out. */
export const matchResults = (items: InboxItem[], results: ActionResult[]): ActionResult[] => {
  const byKey = new Map(results.map((result) => [itemKey(result.ref), result]));
  return items.map(
    (item) =>
      byKey.get(itemKey(item)) ?? {
        ref: { owner: item.owner, repo: item.repo, number: item.number },
        ok: false,
        message: 'No result was returned. Check the pull request on GitHub.',
      }
  );
};
