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
  fetchPRDetails: vi.fn(),
  prepareReview: vi.fn(),
  runAIReview: vi.fn(),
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
  onReviewLog: vi.fn(() => () => {}),
};

const store = () => useCabinStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('window', { electronAPI: api });
  api.playBeep.mockResolvedValue(undefined);
  api.getRepositories.mockResolvedValue([]);
  api.getReviewSessions.mockResolvedValue([]);
  api.fetchPendingReviews.mockResolvedValue([]);
  api.fetchPRDetails.mockImplementation(async (_o: string, repo: string) => pr(repo));
  store().resetActiveReview();
  store().dismissError();
});

describe('active review', () => {
  it('ignores a slow response for the previous PR', async () => {
    const slow = deferred<ReturnType<typeof pr>>();
    api.fetchPRDetails.mockReturnValueOnce(slow.promise);
    const first = store().fetchAndSetActivePR('o', 'a', 1);
    await store().fetchAndSetActivePR('o', 'b', 1);
    slow.resolve(pr('a'));
    await first;
    expect(store().activeReview.pullRequest?.repoName).toBe('b');
  });

  it('ignores a late preparation of the previous PR', async () => {
    const slow = deferred<any>();
    api.prepareReview.mockReturnValueOnce(slow.promise);
    await store().fetchAndSetActivePR('o', 'a', 1);
    const preparing = store().prepareActiveReview();
    await store().fetchAndSetActivePR('o', 'b', 1);
    slow.resolve({ pullRequest: pr('a'), localPath: '/a', workerLogs: [] });
    await preparing;
    expect(store().activeReview).toMatchObject({ pullRequest: { repoName: 'b' }, localPath: '' });
  });

  it('separates a missing PR from other failures', async () => {
    api.fetchPRDetails.mockRejectedValueOnce(new Error('Not Found'));
    await store().fetchAndSetActivePR('o', 'a', 1);
    expect(store().activeReview.loadStatus).toBe('not_found');
    api.fetchPRDetails.mockRejectedValueOnce(new Error('Bad credentials'));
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
    expect(api.submitDecision).toHaveBeenCalledWith('o', 'a', 1, 'APPROVE', 'text', null);
    expect(store().activeReview.pullRequest?.reviewStatus).toBe('approve');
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
