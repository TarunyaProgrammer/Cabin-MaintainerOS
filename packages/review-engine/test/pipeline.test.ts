import * as fs from 'fs';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitHubService } from '@cabin/github';
import { Fixture } from '../../git/test/fixture';
import { GitService } from '../../git/src/index';
import { ReviewPipeline } from '../src/index';

// Test the sources, not whatever was last built into dist.
vi.mock('@cabin/git', () => import('../../git/src/index'));
vi.mock('@cabin/workers', () => import('../../workers/src/index'));

let fx: Fixture;
beforeEach(() => { fx = new Fixture(); });
afterEach(() => fx.cleanup());

function pipeline(headSha: string) {
  const github = {
    fetchPRDetails: vi.fn(async () => ({
      title: 'Change', created_at: '', updated_at: '', mergeable: true,
      head: { ref: 'main', sha: headSha }, base: { ref: 'main' },
    })),
    fetchPRCommits: async () => [],
    fetchChangedFiles: async () => [],
    fetchPRChecks: async () => ({ checks: { check_runs: [] }, status: { statuses: [] } }),
    fetchPRComments: async () => ({ reviewComments: [], issueComments: [], reviews: [] }),
    fetchReviewThreads: async () => [],
  };
  const git = new GitService('', { remoteBaseUrl: fx.remoteBase });
  const engine = new ReviewPipeline(git, github as unknown as GitHubService, path.join(fx.root, 'repos'));
  return { engine, github };
}

describe('ReviewPipeline', () => {
  it("reviews the fork's code and checks its commits when its branch is called main", async () => {
    fx.commit({ 'app.txt': 'contributor\n' }, 'unsigned change');
    const { engine } = pipeline(fx.publishPr(5));

    // The second run uses the existing clone; the outdated target branch is ignored.
    for (const target of ['main', 'old-target']) {
      const result = await engine.execute('acme', 'app', 5, target, () => {});
      expect(result.localPath).toBe(fx.clone);
      expect(fs.readFileSync(path.join(fx.clone, 'app.txt'), 'utf8')).toBe('contributor\n');
      expect(result.pullRequest).toMatchObject({ branchName: 'main', targetBranch: 'main', dcoStatus: 'failed' });
    }
  });

  it('stops when the commit differs from the one GitHub reported', async () => {
    fx.publishPr(5);
    const { engine } = pipeline('a'.repeat(40));
    await expect(engine.execute('acme', 'app', 5, 'main', () => {})).rejects.toThrow(/GitHub reported/);
  });

  it('rejects malicious names before any request', async () => {
    const { engine, github } = pipeline('a'.repeat(40));
    await expect(engine.execute('..', 'app', 5, 'main', () => {})).rejects.toThrow(/owner/);
    await expect(engine.execute('acme', '../../x', 5, 'main', () => {})).rejects.toThrow(/repository/);
    expect(github.fetchPRDetails).not.toHaveBeenCalled();
  });
});
