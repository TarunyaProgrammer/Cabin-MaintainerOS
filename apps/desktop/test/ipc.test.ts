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
    getGitHub: async () => ({ submitReview }),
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
    expect(submitReview).toHaveBeenCalledWith('o', 'r', 1, 'REQUEST_CHANGES', 'fix it');
    const [first, second] = db.saveReviewSession.mock.calls.map(([session]) => session);
    expect(first).toMatchObject({ decision: 'request_changes', reviewResult: aiResult });
    expect(second).toMatchObject({ decision: 'approve', reviewResult: null });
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

it('derives the repository path instead of trusting the UI', async () => {
  await invoke('db:save-repository', { id: 'x', owner: 'o', name: 'r', localPath: '/etc' });
  expect(db.saveRepository.mock.calls[0][0]).toMatchObject({ id: 'o/r', localPath: '/repos/o/r' });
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
