import { describe, expect, it } from 'vitest';
import type { GitHubService } from '@cabin/github';
import type { CommitLogEntry, GitService } from '@cabin/git';
import { CIWorker, DCOWorker, DiscussionWorker } from '../src/index';

const SIGN_OFF = 'Signed-off-by: Dev <dev@example.com>';

function commit(body: string, parents = ['p']): CommitLogEntry {
  return { hash: 'abcdef1234', parents, author_name: 'Dev', author_email: 'd@e.f', message: body.split('\n')[0], body };
}

async function dco(getCommitLog: () => Promise<CommitLogEntry[]>) {
  return new DCOWorker({ getCommitLog } as unknown as GitService).run('/repo', 'base', 'head');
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

  it('reports unknown when git fails', async () => {
    const result = await dco(async () => { throw new Error('boom'); });
    expect(result.status).toBe('failed');
    expect(result.data?.dcoStatus).toBe('unknown');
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
