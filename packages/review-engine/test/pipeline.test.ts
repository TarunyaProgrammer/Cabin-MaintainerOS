import * as fs from 'fs';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitHubService } from '@cabin/github';
import { Fixture } from '../../git/test/fixture';
import { GitService } from '../../git/src/index';
import { loadReview, prepareLocalCopy } from '../src/index';

// Test the sources, not whatever was last built into dist.
vi.mock('@cabin/git', () => import('../../git/src/index'));
vi.mock('@cabin/github', () => import('../../github/src/index'));
vi.mock('@cabin/workers', () => import('../../workers/src/index'));

const HEAD = 'a'.repeat(40);

function fakeGitHub(headSha = HEAD, overrides: Record<string, unknown> = {}) {
  return {
    fetchPRDetails: vi.fn(async () => ({
      title: 'Change', created_at: '', updated_at: '', mergeable: true, commits: 1,
      head: { ref: 'patch-1', sha: headSha }, base: { ref: 'main' },
    })),
    fetchPRCommits: async () => [
      { sha: headSha, parents: [{}], commit: { message: 'x\n\nSigned-off-by: Dev <d@e.f>', author: { name: 'Dev' } } },
    ],
    fetchPRChecks: async () => ({
      checks: { check_runs: [{ name: 'test', status: 'completed', conclusion: 'success' }] },
      status: { statuses: [] },
    }),
    fetchPRComments: async () => ({ reviewComments: [], issueComments: [], reviews: [] }),
    fetchReviewThreads: async () => [{ isResolved: false }],
    client: {
      request: async (route: string) => ({ data: route.includes('/actions/runs') ? { workflow_runs: [] } : [] }),
    },
    ...overrides,
  };
}
const load = (github: object) => loadReview(github as unknown as GitHubService, 'acme', 'app', 5);

describe('loadReview', () => {
  it('returns everything the page needs without a clone', async () => {
    const review = await load(fakeGitHub());
    expect(review).toMatchObject({
      headSha: HEAD,
      prCommitCount: 1,
      unsignedCommitCount: 0,
      pullRequest: {
        id: 'acme/app/5', branchName: 'patch-1', targetBranch: 'main',
        ciStatus: 'passed', mergeConflictStatus: 'passed', dcoStatus: 'passed',
      },
      discussionSummary: { openConversations: 1 },
      repositoryContext: { repoRules: [] },
    });
    expect(review.workerLogs.every((log) => log.status === 'success')).toBe(true);
  });

  it('shows unknown and a log entry for each part that fails', async () => {
    const fail = async () => { throw new Error('boom'); };
    const review = await load(
      fakeGitHub(HEAD, { fetchPRCommits: fail, fetchPRChecks: fail, fetchPRComments: fail, client: { request: fail } })
    );
    expect(review.pullRequest).toMatchObject({ ciStatus: 'unknown', dcoStatus: 'unknown', mergeConflictStatus: 'passed' });
    expect(review.unsignedCommitCount).toBeUndefined();
    expect(review.discussionSummary.summary).toBe('Could not summarize discussions.');
    const failed = review.workerLogs.filter((log) => log.status === 'failed' && log.error?.includes('boom'));
    expect(failed.map((log) => log.workerName)).toEqual([
      'CIWorker', 'DCOWorker', 'DiscussionWorker', 'RepositoryContextWorker',
    ]);
  });

  it('rejects only when the pull request itself cannot be read', async () => {
    const fetchPRDetails = async () => { throw new Error('Not Found'); };
    await expect(load(fakeGitHub(HEAD, { fetchPRDetails }))).rejects.toThrow(/acme\/app#5.*Not Found/);
  });

  it('runs the parts at the same time', async () => {
    const waiting = new Set<string>();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const base = fakeGitHub();
    const held = (name: string, method: () => unknown) => async () => {
      waiting.add(name);
      if (waiting.size === 4) release();
      await gate;
      return method();
    };
    // Would never finish if one part waited for another
    await load({
      ...base,
      fetchPRCommits: held('commits', base.fetchPRCommits),
      fetchPRChecks: held('checks', base.fetchPRChecks),
      fetchPRComments: held('comments', base.fetchPRComments),
      fetchReviewThreads: held('threads', base.fetchReviewThreads),
    });
    expect(waiting.size).toBe(4);
  });
});

describe('prepareLocalCopy', () => {
  let fx: Fixture;
  beforeEach(() => { fx = new Fixture(); });
  afterEach(() => fx.cleanup());

  function prepare(headSha: string, owner = 'acme', repoName = 'app') {
    const github = fakeGitHub(headSha);
    const progress: string[] = [];
    const result = prepareLocalCopy(
      new GitService('', { remoteBaseUrl: fx.remoteBase }),
      github as unknown as GitHubService,
      path.join(fx.root, 'repos'),
      { owner, repoName, prNumber: 5 },
      ({ status }) => progress.push(status)
    );
    return { result, github, progress };
  }

  it('clones once, then updates the clone, and checks out the pull request', async () => {
    for (const text of ['first\n', 'second\n']) {
      fx.commit({ 'app.txt': text }, 'change');
      const { result, progress } = prepare(fx.publishPr(5));
      expect(await result).toBe(fx.clone);
      expect(fs.readFileSync(path.join(fx.clone, 'app.txt'), 'utf8')).toBe(text);
      expect(progress.at(-1)).toBe('success');
    }
  });

  it('fails when the commit differs from the one GitHub reported', async () => {
    fx.publishPr(5);
    const { result, progress } = prepare(HEAD);
    await expect(result).rejects.toThrow(/GitHub reported/);
    expect(progress.at(-1)).toBe('failed');
  });

  it('rejects malicious names before any request', async () => {
    const { result, github } = prepare(HEAD, '..');
    await expect(result).rejects.toThrow(/owner/);
    await expect(prepare(HEAD, 'acme', '../../x').result).rejects.toThrow(/repository/);
    expect(github.fetchPRDetails).not.toHaveBeenCalled();
  });
});
