import { describe, expect, it, vi } from 'vitest';
import type { GitHubService } from '@cabin/github';
import { CIWorker, DCOWorker, DiscussionWorker, RepositoryContextWorker } from '../src/index';

const SIGN_OFF = 'Signed-off-by: Dev <dev@example.com>';

function commit(message: string, parents = ['p']) {
  return { sha: 'abcdef1234', parents, commit: { message, author: { name: 'Dev' } } };
}

function dco(fetchPRCommits: () => Promise<unknown[]>, commitCount = 1) {
  return new DCOWorker({ fetchPRCommits } as unknown as GitHubService).run('acme', 'app', 1, commitCount);
}

describe('DCOWorker', () => {
  it.each([
    ['no commits', [], 'unknown'],
    ['only merge commits', [commit('merge', ['a', 'b'])], 'unknown'],
    ['signed', [commit(`fix\n\ntext\n\n${SIGN_OFF}\n`)], 'passed'],
    ['signed, plus an unsigned merge', [commit(`fix\n\n${SIGN_OFF}`), commit('merge', ['a', 'b'])], 'passed'],
    ['one unsigned', [commit(`fix\n\n${SIGN_OFF}`), commit('oops')], 'failed'],
    ['mentioned mid-sentence', [commit(`fix\n\nplease add ${SIGN_OFF}`)], 'failed'],
    ['no name', [commit('fix\n\nSigned-off-by: <dev@example.com>')], 'failed'],
  ])('%s', async (_name, commits, expected) => {
    expect((await dco(async () => commits)).data?.dcoStatus).toBe(expected);
  });

  it('reports unknown when GitHub fails or cannot list all commits', async () => {
    const result = await dco(async () => { throw new Error('boom'); });
    expect(result.status).toBe('failed');
    expect(result.data?.dcoStatus).toBe('unknown');
    const signed = async () => [commit(`fix\n\n${SIGN_OFF}`)];
    expect((await dco(signed, 250)).data?.dcoStatus).toBe('passed');
    expect((await dco(signed, 251)).data?.dcoStatus).toBe('unknown');
  });

  it('handles a hostile message quickly', async () => {
    const start = Date.now();
    await dco(async () => [commit(`Signed-off-by: ${' '.repeat(500_000)}x`)]);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe('CIWorker', () => {
  async function ci(runs: [string, string | null][], states: string[] = []) {
    const worker = new CIWorker({
      fetchPRChecks: async () => ({
        checks: { check_runs: runs.map(([status, conclusion], i) => ({ name: `run ${i}`, status, conclusion })) },
        status: { statuses: states.map((state) => ({ context: 'ci', state })) },
      }),
      client: { request: async () => ({ data: { workflow_runs: [] } }) },
    } as unknown as GitHubService);
    return (await worker.run('acme', 'app', 'sha')).data!;
  }

  it.each([
    ['success', 'passed'], ['neutral', 'passed'], ['skipped', 'passed'],
    ['failure', 'failed'], ['timed_out', 'failed'], ['cancelled', 'failed'], ['startup_failure', 'failed'],
    ['action_required', 'pending'], ['stale', 'pending'], ['something_new', 'unknown'], [null, 'unknown'],
  ])('conclusion %s is %s', async (conclusion, expected) => {
    expect((await ci([['completed', 'success'], ['completed', conclusion]])).status).toBe(expected);
  });

  it('keeps the action_required detail', async () => {
    expect((await ci([['completed', 'action_required']])).details[0].conclusion).toBe('action_required');
  });

  it('combines runs and statuses, worst first', async () => {
    expect((await ci([])).status).toBe('unknown');
    expect((await ci([['waiting', null]])).status).toBe('pending');
    expect((await ci([['completed', 'failure'], ['queued', null]])).status).toBe('failed');
    expect((await ci([['completed', 'success']], ['pending'])).status).toBe('pending');
    expect((await ci([['completed', 'success']], ['error'])).status).toBe('failed');
  });
});

describe('CIWorker with runs that wait for approval', () => {
  const run = (conclusion: string, heldRuns: () => Promise<any[]>) =>
    new CIWorker({
      fetchPRChecks: async () => ({
        checks: { check_runs: [{ name: 'x', status: 'completed', conclusion }] },
        status: { statuses: [] },
      }),
      client: { request: async () => ({ data: { workflow_runs: await heldRuns() } }) },
    } as unknown as GitHubService).run('acme', 'app', 'sha');
  const held = async () => [{ id: 1, head_sha: 'sha' }];
  const broken = async () => { throw new Error('403'); };

  it('never passes while runs are held, or when that cannot be checked', async () => {
    const pending = await run('success', held);
    expect(pending.data).toMatchObject({ status: 'pending', details: [{}, { conclusion: 'action_required' }] });
    expect((await run('failure', held)).data!.status).toBe('failed');
    expect(await run('success', broken)).toMatchObject({ status: 'failed', data: { status: 'unknown' }, error: expect.stringContaining('403') });
    expect((await run('failure', broken)).data!.status).toBe('failed');
  });
});

describe('RepositoryContextWorker', () => {
  function worker(files: Record<string, string>) {
    const request = vi.fn(async (_route: string, { path, ref }: any) => {
      expect(ref).toBe('develop');
      if (path in files) return { data: files[path] };
      const prefix = path ? `${path}/` : '';
      const names = Object.keys(files).filter((name) => name.startsWith(prefix));
      if (names.length === 0) throw Object.assign(new Error('Not Found'), { status: 404 });
      return { data: names.map((name) => ({ name: name.slice(prefix.length), type: 'file' })) };
    });
    return new RepositoryContextWorker({ client: { request } } as unknown as GitHubService);
  }

  it('reads the guides of the base branch, in any letter case', async () => {
    const { data } = await worker({
      '.github/PULL_REQUEST_TEMPLATE.md': 'template',
      'CONTRIBUTING.md': 'c'.repeat(400),
      'package.json': '{"scripts":{"test":"x","lint":"y"}}',
    }).run('acme', 'app', 'develop');
    expect(data).toEqual({
      prTemplate: 'template',
      contributing: `${'c'.repeat(300)}...`,
      repoRules: ['npm scripts found: test, lint'],
    });
  });

  it('accepts repositories without any of them', async () => {
    expect(await worker({}).run('acme', 'app', 'develop')).toMatchObject({ status: 'success', data: { repoRules: [] } });
  });
});

describe('DiscussionWorker', () => {
  function review(login: string, state: string, day: number) {
    return { id: day, user: { login }, state, submitted_at: `2026-01-0${day}T00:00:00Z`, body: `${login} ${state}` };
  }

  it('uses real thread state and the latest verdict of each reviewer', async () => {
    const worker = new DiscussionWorker({
      fetchPRComments: async () => ({
        reviewComments: [{ path: 'a.ts', body: 'this is not fixed', user: { login: 'ann' } }],
        issueComments: [],
        reviews: [
          review('ann', 'CHANGES_REQUESTED', 1), review('ann', 'COMMENTED', 2),
          review('bob', 'CHANGES_REQUESTED', 1), review('bob', 'APPROVED', 3),
          review('cat', 'CHANGES_REQUESTED', 1), review('cat', 'DISMISSED', 2),
          review('dan', 'APPROVED', 1), review('dan', 'CHANGES_REQUESTED', 4),
        ],
      }),
      fetchReviewThreads: async () => [{ isResolved: true }, { isResolved: false }, { isResolved: false }],
    } as unknown as GitHubService);

    const { data } = await worker.run('acme', 'app', 1);
    expect(data).toMatchObject({ resolvedDiscussions: 1, openConversations: 2 });
    expect(data!.requestedChanges).toEqual(['Review by ann: ann CHANGES_REQUESTED', 'Review by dan: dan CHANGES_REQUESTED']);
  });
});
