import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxItem, InboxSnapshot } from '@cabin/shared';
import {
  NO_FILTERS,
  countNeedsMaintainer,
  filterItems,
  groupItems,
  isBatchMergeable,
  itemKey,
  matchResults,
  moveSelection,
  parseMergeMethod,
  pinnedKey,
  relativeAge,
  repositoriesOf,
  revealHiddenCharacters,
  rowNote,
} from '../src/lib/inbox';
import { reviewBackPath, fromInbox } from '../src/lib/routes';
import { useInboxStore } from '../src/inbox-store';

const item = (number: number, patch: Partial<InboxItem> = {}): InboxItem => ({
  owner: 'octo',
  repo: 'island',
  number,
  title: `Change ${number}`,
  url: `https://github.com/octo/island/pull/${number}`,
  author: 'mira',
  authorIsBot: false,
  isFirstTimeContributor: false,
  isDraft: false,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  labels: [],
  assignees: [],
  additions: 1,
  deletions: 1,
  changedFileCount: 1,
  files: ['a.ts'],
  filesTruncated: false,
  sensitiveFiles: [],
  headSha: 'a'.repeat(40),
  baseRef: 'main',
  ciStatus: 'passed',
  runsAwaitingApproval: [],
  mergeable: 'mergeable',
  reviewDecision: 'none',
  closingIssues: [],
  nextAction: 'review',
  nextActionReason: '',
  ...patch,
});
const bot = (number: number, patch: Partial<InboxItem> = {}) =>
  item(number, { author: 'dependabot[bot]', authorIsBot: true, nextAction: 'merge', ...patch });

describe('grouping', () => {
  it('orders sections by urgency and leaves out empty ones', () => {
    const sections = groupItems([
      item(1, { nextAction: 'draft' }),
      item(2, { nextAction: 'merge' }),
      item(3, { nextAction: 'approve_ci' }),
      item(4, { nextAction: 'waiting_on_ci' }),
    ]);
    expect(sections.map((s) => s.action)).toEqual(['approve_ci', 'merge', 'waiting_on_ci', 'draft']);
  });

  it('puts the longest waiting first and batchable updates last', () => {
    const [merge] = groupItems([
      bot(1, { createdAt: '2025-01-01T00:00:00Z' }),
      item(2, { nextAction: 'merge', createdAt: '2026-01-03T00:00:00Z' }),
      item(3, { nextAction: 'merge', createdAt: '2026-01-02T00:00:00Z' }),
    ]);
    expect(merge.items.map((i) => i.number)).toEqual([3, 2, 1]);
  });

  it('counts only what needs the maintainer', () => {
    expect(
      countNeedsMaintainer([
        item(1, { nextAction: 'approve_ci' }),
        item(2),
        item(3, { nextAction: 'merge' }),
        item(4, { nextAction: 'waiting_on_ci' }),
        item(5, { nextAction: 'waiting_on_contributor' }),
        item(6, { nextAction: 'draft' }),
      ])
    ).toBe(3);
  });

  it('batches only dependency bots with passed checks', () => {
    expect(isBatchMergeable(bot(1))).toBe(true);
    expect(isBatchMergeable(bot(1, { ciStatus: 'unknown' }))).toBe(false);
    expect(isBatchMergeable(bot(1, { nextAction: 'review' }))).toBe(false);
    expect(isBatchMergeable(bot(1, { author: 'some-app[bot]' }))).toBe(false);
    expect(isBatchMergeable(item(1, { nextAction: 'merge' }))).toBe(false);
  });
});

describe('filtering', () => {
  const items = [
    item(12, { title: 'Fix notch layout', labels: ['bug'] }),
    item(13, { repo: 'cabin', author: 'jonas' }),
    bot(14),
  ];
  const numbers = (patch: object) => filterItems(items, { ...NO_FILTERS, ...patch }).map((i) => i.number);

  it('returns everything without filters', () => expect(numbers({})).toEqual([12, 13, 14]));
  it('matches every word across title, repository, number, author and labels', () => {
    expect(numbers({ search: ' NOTCH bug ' })).toEqual([12]);
    expect(numbers({ search: '@jonas' })).toEqual([13]);
    expect(numbers({ search: '#14' })).toEqual([14]);
    expect(numbers({ search: 'notch jonas' })).toEqual([]);
  });
  it('combines repository and bot filters', () => {
    expect(numbers({ repository: 'Octo/Island' })).toEqual([12, 14]);
    expect(numbers({ repository: 'octo/island', hideBots: true })).toEqual([12]);
  });
  it('lists every repository once', () => expect(repositoriesOf(items)).toEqual(['octo/cabin', 'octo/island']));
});

describe('selection', () => {
  const keys = ['a', 'b', 'c'];
  it('starts at the top and stops at both ends', () => {
    expect(moveSelection(keys, null, 1)).toBe('a');
    expect(moveSelection(keys, 'a', 1)).toBe('b');
    expect(moveSelection(keys, 'c', 1)).toBe('c');
    expect(moveSelection(keys, 'a', -1)).toBe('a');
    expect(moveSelection([], 'a', 1)).toBeNull();
  });
  it('keeps the position when the selected row has gone', () => {
    expect(moveSelection(keys, 'gone', 1, 1)).toBe('b');
    expect(moveSelection(keys, 'gone', -1, 1)).toBe('a');
    expect(moveSelection(keys, 'gone', 1, 9)).toBe('c');
  });
});

describe('text helpers', () => {
  const now = Date.parse('2026-06-01T12:00:00Z');
  it.each([
    ['2026-06-01T12:00:30Z', 'just now'],
    ['2026-06-01T11:55:00Z', '5 min ago'],
    ['2026-06-01T09:00:00Z', '3 h ago'],
    ['2026-05-31T11:00:00Z', '1 day ago'],
    ['2026-05-20T12:00:00Z', '12 days ago'],
    ['2026-01-01T12:00:00Z', '4 months ago'],
    ['2023-01-01T12:00:00Z', '3 years ago'],
    ['nonsense', 'unknown'],
  ])('describes %s as %s', (iso, text) => expect(relativeAge(iso, now)).toBe(text));

  it('shows characters that could disguise a path', () => {
    expect(revealHiddenCharacters('src/\u202Esj.ts')).toBe('src/\\u{202e}sj.ts');
    expect(revealHiddenCharacters('a\nb')).toBe('a\\u{a}b');
    expect(revealHiddenCharacters('src/größe 文件.ts')).toBe('src/größe 文件.ts');
  });

  it('falls back to squash for unknown stored methods', () => {
    expect(parseMergeMethod('rebase')).toBe('rebase');
    expect(parseMergeMethod('force')).toBe('squash');
    expect(parseMergeMethod(null)).toBe('squash');
  });

  it('leads back to the inbox only from the inbox', () => {
    expect(reviewBackPath(fromInbox)).toBe('/inbox');
    expect(reviewBackPath(null)).toBe('/queue');
    expect(reviewBackPath({ from: 'https://evil.test' })).toBe('/queue');
  });
});

describe('results', () => {
  it('matches by reference and reports missing ones as failed', () => {
    const results = matchResults(
      [item(1), item(2)],
      [{ ref: { owner: 'Octo', repo: 'Island', number: 2 }, ok: true, message: 'Merged' }]
    );
    expect(results.map((r) => r.ok)).toEqual([false, true]);
  });
  it('drops a selection when commits are pushed', () => {
    expect(pinnedKey(bot(1))).not.toBe(pinnedKey(bot(1, { headSha: 'b'.repeat(40) })));
  });
});

describe('store', () => {
  const api = {
    getInbox: vi.fn(),
    refreshInbox: vi.fn(),
    approveWorkflowRuns: vi.fn(),
    mergePullRequest: vi.fn(),
    mergeBotPullRequests: vi.fn(),
  };
  const snapshot = (fetchedAt: string | null, items: InboxItem[] = []): InboxSnapshot => ({ items, fetchedAt, warnings: [] });
  const store = () => useInboxStore.getState();
  const ref = { owner: 'octo', repo: 'island', number: 1 };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('window', { electronAPI: api });
    useInboxStore.setState({ snapshot: null, refreshing: false, refreshError: null, pending: {}, results: {} });
    api.refreshInbox.mockResolvedValue(snapshot('2026-01-02T00:00:00Z'));
  });

  it('never replaces newer data with older data', async () => {
    store().applySnapshot(snapshot('2026-01-02T00:00:00Z', [item(1)]));
    api.getInbox.mockResolvedValue(snapshot('2026-01-01T00:00:00Z'));
    await store().loadCached();
    api.getInbox.mockResolvedValue(snapshot(null));
    await store().loadCached();
    expect(store().snapshot?.items).toHaveLength(1);
  });

  it('keeps the last good data when a refresh fails', async () => {
    store().applySnapshot(snapshot('2026-01-01T00:00:00Z', [item(1)]));
    api.refreshInbox.mockRejectedValue(new Error("Error invoking remote method 'inbox:refresh': Error: offline"));
    await store().refresh(true);
    expect(store()).toMatchObject({ refreshing: false, refreshError: 'offline' });
    expect(store().snapshot?.items).toHaveLength(1);
  });

  it('pins the commit, submits once', async () => {
    let finish!: (value: unknown) => void;
    api.approveWorkflowRuns.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const first = store().approveCi(item(1));
    await store().approveCi(item(1));
    expect(api.approveWorkflowRuns.mock.calls).toEqual([[{ ...ref, expectedHeadSha: 'a'.repeat(40) }]]);
    expect(store().pending).toEqual({ [itemKey(ref)]: 'approve_ci' });
    finish({ ref, ok: true, message: 'Approved' });
    await first;
    expect(store().pending).toEqual({});
    expect(store().results[itemKey(ref)]).toMatchObject({ ok: true, message: 'Approved' });
  });

  it('shows a refusal and a rejected call the same way', async () => {
    api.mergePullRequest.mockResolvedValueOnce({ ref, ok: false, message: 'New commits were pushed' });
    await store().merge(item(1), 'squash', false);
    expect(store().results[itemKey(ref)]).toMatchObject({ ok: false, message: 'New commits were pushed' });
    api.mergeBotPullRequests.mockRejectedValueOnce(new Error('offline'));
    await store().mergeBots([bot(1), bot(2)], 'squash');
    expect(Object.values(store().results).map((r) => r.message)).toEqual(['offline', 'offline']);
  });

  it('shares one request between refreshes and clears the error once data arrives', async () => {
    useInboxStore.setState({ refreshError: 'offline' });
    await Promise.all([store().refresh(true), store().refresh(true)]);
    expect(api.refreshInbox).toHaveBeenCalledTimes(1);
    expect(store()).toMatchObject({ refreshing: false, refreshError: null });
  });
});

describe('rowNote', () => {
  it('is silent about what the section already says', () => {
    expect(rowNote(item(1, { nextAction: 'approve_ci', sensitiveFiles: [], filesTruncated: false }))).toBeNull();
    expect(rowNote(item(2, { nextAction: 'merge', ciStatus: 'passed', reviewDecision: 'approved' }))).toBeNull();
    expect(
      rowNote(item(3, { nextAction: 'review', ciStatus: 'passed', nextActionReason: 'Ready for your review. CI passed.' }))
    ).toBeNull();
  });

  it('keeps every warning', () => {
    const nextActionReason = 'Read this first';
    const warnings: Partial<InboxItem>[] = [
      { nextAction: 'approve_ci', sensitiveFiles: ['package.json'] },
      { nextAction: 'approve_ci', sensitiveFiles: [], filesTruncated: true },
      { nextAction: 'merge', ciStatus: 'unknown' },
      { nextAction: 'merge', ciStatus: 'passed', reviewDecision: 'review_required' },
      { nextAction: 'review', ciStatus: 'passed' },
      { nextAction: 'waiting_on_contributor' },
    ];
    for (const patch of warnings) expect(rowNote(item(1, { ...patch, nextActionReason }))).toBe(nextActionReason);
  });
});
