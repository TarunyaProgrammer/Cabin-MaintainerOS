import { beforeEach, describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => Promise<any>>(),
  openExternal: vi.fn(),
}));
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: any) => electron.handlers.set(channel, fn) },
  shell: { openExternal: electron.openExternal, openPath: vi.fn(), beep: vi.fn() },
}));

import { registerIpcHandlers } from '../src/ipc';
import { KeyedLock } from '../src/keyed-lock';

const aiResult = {
  summary: 's',
  overallRisk: 'high',
  confidence: 60,
  highSeverityFindings: [],
  mediumSeverityFindings: [],
  lowSeverityFindings: [],
  filesMentioned: [],
  suggestions: [],
  estimatedApprovalRecommendation: 'request_changes',
};

const trusted = { trusted: true };
const submitReview = vi.fn();
const graphql = vi.fn();
const inbox = { refreshAfterAction: vi.fn(async () => {}) };
const prefs = { savePrefs: vi.fn(), snooze: vi.fn(async () => []), saveNote: vi.fn() };
const notifications = { updateBadge: vi.fn(async () => {}), markRead: vi.fn() };
const reviews = { queue: vi.fn(), cancel: vi.fn(), retry: vi.fn(), markSeen: vi.fn() };
const db = {
  saveReviewSession: vi.fn(),
  updateCachedPullRequestStatus: vi.fn(),
  saveRepository: vi.fn(),
};
const invoke = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!(trusted, ...args);

beforeEach(() => {
  vi.clearAllMocks();
  registerIpcHandlers({
    db,
    reposDir: '/repos',
    inbox,
    prefs,
    notifications,
    reviews,
    getGitHub: async () => ({ submitReview, client: { graphql } }),
    isTrustedSender: (event: any) => event === trusted,
  } as any);
});

it('rejects foreign senders and invalid arguments before doing anything', async () => {
  const submit = electron.handlers.get('github:submit-review')!;
  await expect(submit({}, 'o', 'r', 1, 'APPROVE', '', null)).rejects.toThrow('untrusted sender');
  await expect(invoke('github:submit-review', '../o', 'r', 1, 'APPROVE', '', null)).rejects.toThrow('Invalid arguments');
  await expect(invoke('github:submit-review', 'o', 'r', 1, 'MERGE', '', null)).rejects.toThrow('Invalid arguments');
  expect(submitReview).not.toHaveBeenCalled();
});

describe('decisions', () => {
  it('stores the real AI result, or null, with a submitted review', async () => {
    await invoke('github:submit-review', 'o', 'r', 1, 'REQUEST_CHANGES', 'fix it', aiResult);
    await invoke('github:submit-review', 'o', 'r', 2, 'APPROVE', '', null);
    expect(submitReview).toHaveBeenCalledWith('o', 'r', 1, 'REQUEST_CHANGES', 'fix it', undefined);
    const [first, second] = db.saveReviewSession.mock.calls.map(([session]) => session);
    expect(first).toMatchObject({ decision: 'request_changes', reviewResult: aiResult });
    expect(second).toMatchObject({ decision: 'approve', reviewResult: null });
  });

  it('passes line comments on with the reviewed commit, and validates them', async () => {
    const inline = { comments: [{ path: 'a.ts', line: 3, body: 'x' }], headSha: 'a'.repeat(40) };
    await invoke('github:submit-review', 'o', 'r', 1, 'COMMENT', 'text', null, inline);
    expect(submitReview).toHaveBeenCalledWith('o', 'r', 1, 'COMMENT', 'text', inline);
    const many = { ...inline, comments: Array(31).fill(inline.comments[0]) };
    for (const bad of [{ ...inline, headSha: 'main' }, { ...inline, comments: [{ path: 'a.ts', line: 0, body: 'x' }] }, many]) {
      await expect(invoke('github:submit-review', 'o', 'r', 1, 'COMMENT', '', null, bad)).rejects.toThrow('Invalid arguments');
    }
    expect(submitReview).toHaveBeenCalledOnce();
  });

  it('records nothing when GitHub rejects the review', async () => {
    submitReview.mockRejectedValueOnce(new Error('422'));
    await expect(invoke('github:submit-review', 'o', 'r', 1, 'APPROVE', '', null)).rejects.toThrow('422');
    expect(db.saveReviewSession).not.toHaveBeenCalled();
  });

  it('marks a local resolution as such', async () => {
    await invoke('review:resolve-locally', 'o', 'r', 1, '');
    expect(db.saveReviewSession.mock.calls[0][0]).toMatchObject({ decision: 'resolved_locally', reviewResult: null });
    expect(db.updateCachedPullRequestStatus).toHaveBeenCalledWith('o/r/1', 'resolved_locally');
  });
});

it('validates inbox actions, returns refusals and refreshes the inbox afterwards', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const ref = { owner: 'o', repo: 'r', number: 1, expectedHeadSha: 'a'.repeat(40) };
  await expect(invoke('inbox:merge', { ...ref, expectedHeadSha: 'main' }, 'squash', false)).rejects.toThrow('Invalid');
  await expect(invoke('inbox:merge', ref, 'octopus', false)).rejects.toThrow('Invalid');
  await expect(invoke('inbox:merge-bots', Array(26).fill(ref), 'squash')).rejects.toThrow('Invalid');
  expect(graphql).not.toHaveBeenCalled();

  graphql.mockResolvedValue({ repository: { pullRequest: { state: 'CLOSED' } } });
  expect(await invoke('inbox:approve-ci', ref)).toMatchObject({ ok: false, message: 'This pull request is closed.' });
  expect(await invoke('inbox:merge-bots', [ref], 'squash')).toHaveLength(1);
  expect(inbox.refreshAfterAction).toHaveBeenCalledTimes(2);
  expect(log.mock.calls[0][0]).toBe('[Action] approve-ci: o/r#1@aaaaaaa');
  log.mockRestore();
});

it('derives the repository path instead of trusting the UI', async () => {
  await invoke('db:save-repository', { id: 'x', owner: 'o', name: 'r', localPath: '/etc' });
  expect(db.saveRepository.mock.calls[0][0]).toMatchObject({ id: 'o/r', localPath: '/repos/o/r' });
});

it('validates preferences, snoozes, notes and read marks', async () => {
  const ref = { owner: 'o', repo: 'r', number: 1 };
  await expect(invoke('prefs:save', { starredRepos: ['no-slash'] })).rejects.toThrow('Invalid');
  await expect(invoke('snooze:add', ref, 'tomorrow')).rejects.toThrow('Invalid');
  await expect(invoke('notes:save', { key: '../x', body: '' })).rejects.toThrow('Invalid note key');
  await expect(invoke('notifications:read', 'some')).rejects.toThrow('Invalid');

  await invoke('prefs:save', { starredRepos: ['o/r'], unknown: 1 });
  expect(prefs.savePrefs).toHaveBeenCalledExactlyOnceWith({ starredRepos: ['o/r'] });
  await invoke('snooze:add', ref, '2030-01-01T00:00:00.000Z');
  expect(notifications.updateBadge).toHaveBeenCalledOnce();
  for (const key of ['o/r.js#12', '@ann', '@dependabot[bot]']) await invoke('notes:save', { key, body: 'x' });
  expect(prefs.saveNote).toHaveBeenCalledTimes(3);
  await invoke('notifications:read', 'all');
  expect(notifications.markRead).toHaveBeenCalledWith('all');
});

it('opens only safe external links', async () => {
  await expect(invoke('util:open-external', 'file:///etc/passwd')).rejects.toThrow('https');
  await invoke('util:open-external', 'https://github.com/o/r');
  expect(electron.openExternal.mock.calls).toEqual([['https://github.com/o/r']]);
});

it('runs work on one clone in order, also after a failure, without blocking other clones', async () => {
  const lock = new KeyedLock();
  const order: string[] = [];
  let finishFirst!: () => void;
  const first = lock.run('a', async () => {
    await new Promise<void>((resolve) => (finishFirst = resolve));
    order.push('a1');
    throw new Error('failed');
  });
  const second = lock.run('a', async () => order.push('a2'));
  await lock.run('b', async () => order.push('b'));
  finishFirst();
  await expect(first).rejects.toThrow('failed');
  await second;
  expect(order).toEqual(['b', 'a1', 'a2']);
});

it('validates review jobs', async () => {
  const request = { ref: { owner: 'o', repo: 'r', number: 1 }, title: 't', author: 'a' };
  const id = '7b2c1c0e-8f4d-4d2f-9a64-0f6f5f0f3b11';
  await expect(invoke('reviews:queue', [])).rejects.toThrow('Invalid');
  await expect(invoke('reviews:queue', Array(26).fill(request))).rejects.toThrow('Invalid');
  await expect(invoke('reviews:queue', [{ ...request, ref: { ...request.ref, repo: '..' } }])).rejects.toThrow('Invalid');
  await expect(invoke('reviews:queue', [request], { tool: 'other' })).rejects.toThrow('Invalid');
  await expect(invoke('reviews:cancel', ['x'])).rejects.toThrow('Invalid');
  expect(reviews.queue).not.toHaveBeenCalled();

  await invoke('reviews:queue', [request], { tool: 'codex', first: true });
  expect(reviews.queue).toHaveBeenCalledWith([request], { tool: 'codex', first: true });
  await invoke('reviews:queue', [request]);
  await invoke('reviews:retry', id);
  expect(reviews.retry).toHaveBeenCalledWith(id);
});
