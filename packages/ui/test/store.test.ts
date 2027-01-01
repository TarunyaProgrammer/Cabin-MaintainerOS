import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCabinStore } from '../src/store';

const pr = (repo: string) => ({
  id: `o/${repo}/1`,
  repoOwner: 'o',
  repoName: repo,
  prNumber: 1,
  targetBranch: 'main',
  labels: ['bug'],
  assignees: [],
  reviewStatus: 'pending',
});

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

const api = {
  loadReview: vi.fn(),
  getLocalPath: vi.fn(),
  prepareLocalCopy: vi.fn(),
  submitDecision: vi.fn(),
  resolveReviewLocally: vi.fn(),
  addLabels: vi.fn(),
  saveSettings: vi.fn(),
  getSettings: vi.fn(),
  getRepositories: vi.fn(),
  getReviewSessions: vi.fn(),
  fetchPendingReviews: vi.fn(),
  playBeep: vi.fn(),
  onReviewProgress: vi.fn(() => () => {}),
};

const store = () => useCabinStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('window', { electronAPI: api });
  api.playBeep.mockResolvedValue(undefined);
  api.getRepositories.mockResolvedValue([]);
  api.getReviewSessions.mockResolvedValue([]);
  api.fetchPendingReviews.mockResolvedValue([]);
  api.loadReview.mockImplementation(async (_o: string, repo: string) => ({ pullRequest: pr(repo), workerLogs: [] }));
  api.getLocalPath.mockResolvedValue(null);
  store().resetActiveReview();
  store().dismissError();
});

describe('active review', () => {
  it('ignores a slow response for the previous PR', async () => {
    const slow = deferred<any>();
    api.loadReview.mockReturnValueOnce(slow.promise);
    const first = store().fetchAndSetActivePR('o', 'a', 1);
    await store().fetchAndSetActivePR('o', 'b', 1);
    slow.resolve({ pullRequest: pr('a'), workerLogs: [] });
    await first;
    expect(store().activeReview.pullRequest?.repoName).toBe('b');
  });

  it('is ready without a local copy, and ignores a late download for the previous PR', async () => {
    const slow = deferred<any>();
    api.prepareLocalCopy.mockReturnValueOnce(slow.promise);
    await store().fetchAndSetActivePR('o', 'a', 1);
    expect(store().activeReview).toMatchObject({ loadStatus: 'ready', localPath: null, copyStep: null });
    expect(api.prepareLocalCopy).not.toHaveBeenCalled();
    const downloading = store().downloadLocalCopy();
    await store().fetchAndSetActivePR('o', 'b', 1);
    slow.resolve({ localPath: '/a' });
    await downloading;
    expect(store().activeReview).toMatchObject({ pullRequest: { repoName: 'b' }, localPath: null });
  });

  it('reports a failed download without leaving the review', async () => {
    api.prepareLocalCopy.mockRejectedValueOnce(new Error('disk full'));
    await store().fetchAndSetActivePR('o', 'a', 1);
    await store().downloadLocalCopy();
    expect(store().activeReview).toMatchObject({ loadStatus: 'ready', copyStep: null, copyError: 'disk full' });
  });

  it('separates a missing PR from other failures', async () => {
    api.loadReview.mockRejectedValueOnce(new Error('Not Found'));
    await store().fetchAndSetActivePR('o', 'a', 1);
    expect(store().activeReview.loadStatus).toBe('not_found');
    api.loadReview.mockRejectedValueOnce(new Error('Bad credentials'));
    await store().fetchAndSetActivePR('o', 'a', 1);
    expect(store().activeReview).toMatchObject({ loadStatus: 'error', loadError: 'Bad credentials' });
  });
});

describe('failed changes', () => {
  beforeEach(() => store().fetchAndSetActivePR('o', 'a', 1));

  it('rejects and keeps the review pending when GitHub refuses it', async () => {
    api.submitDecision.mockRejectedValueOnce(new Error('refused'));
    await expect(store().submitReviewDecision('APPROVE', 'text')).rejects.toThrow('refused');
    expect(store().activeReview.pullRequest?.reviewStatus).toBe('pending');
  });

  it('passes a null result when no AI review was run', async () => {
    await store().submitReviewDecision('APPROVE', 'text');
    expect(api.submitDecision).toHaveBeenCalledWith('o', 'a', 1, 'APPROVE', 'text', null, undefined);
    expect(store().activeReview.pullRequest?.reviewStatus).toBe('approve');
  });

  it('hands over the comments on lines', async () => {
    const inline = { comments: [{ path: 'a.ts', line: 3, body: 'x' }], headSha: 'abc' };
    await store().submitReviewDecision('COMMENT', 'text', null, inline);
    expect(api.submitDecision).toHaveBeenCalledWith('o', 'a', 1, 'COMMENT', 'text', null, inline);
  });

  it('rejects for local resolution, labels and settings', async () => {
    api.resolveReviewLocally.mockRejectedValueOnce(new Error('a'));
    api.addLabels.mockRejectedValueOnce(new Error('b'));
    api.saveSettings.mockRejectedValueOnce(new Error('c'));
    await expect(store().resolveReviewLocally('o', 'a', 1, '')).rejects.toThrow('a');
    await expect(store().addLabels(['x'])).rejects.toThrow('b');
    await expect(store().saveSettings({ theme: 'dark' })).rejects.toThrow('c');
    expect(store().activeReview.pullRequest?.labels).toEqual(['bug']);
  });
});

describe('error banner', () => {
  it('clears when the failed action succeeds, not when another one does', async () => {
    api.fetchPendingReviews.mockRejectedValueOnce(new Error('offline'));
    await store().fetchReviews();
    expect(store().error).toBe('offline');
    await store().loadHistory();
    expect(store().error).toBe('offline');
    await store().fetchReviews();
    expect(store().error).toBeNull();
  });
});
