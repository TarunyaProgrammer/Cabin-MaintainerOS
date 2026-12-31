import { expect, it, vi } from 'vitest';
import { approveWorkflowRuns, mergeMany, mergePullRequest, rerunFailedRuns } from '../src/index';

const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const ref = (number = 1) => ({ owner: 'me', repo: 'app', number, expectedHeadSha: HEAD });

const rollup = (conclusion: string) => ({
  state: conclusion,
  contexts: { pageInfo: {}, nodes: [{ __typename: 'CheckRun', status: 'COMPLETED', conclusion }] },
});

const pull = ({ checks = rollup('SUCCESS'), ...overrides }: Record<string, any> = {}) => ({
  state: 'OPEN',
  isDraft: false,
  mergeable: 'MERGEABLE',
  headRefOid: HEAD,
  baseRefName: 'main',
  author: { __typename: 'Bot', login: 'dependabot' },
  headCommit: { nodes: [{ commit: { oid: HEAD, statusCheckRollup: checks } }] },
  ...overrides,
});

interface Setup {
  pulls?: (number: number) => any;
  runs?: any[];
  onWrite?: (route: string, params: any) => void;
}

function setup({ pulls = () => pull(), runs = [], onWrite }: Setup = {}) {
  const writes: string[] = [];
  const client = {
    graphql: vi.fn(async (_query: string, { number }: any) => ({
      repository: { squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: true, pullRequest: pulls(number) },
    })),
    request: vi.fn(async (route: string, params: any) => {
      if (route.startsWith('GET')) {
        return { data: { workflow_runs: params.status ? runs.filter((r) => r.conclusion === params.status) : runs } };
      }
      onWrite?.(route, params);
      writes.push(`${route.split('/').pop()} ${params.run_id ?? params.pull_number}`);
      return { data: {} };
    }),
  };
  return { client: client as any, writes };
}

const sleep = vi.fn(async () => {});
const held = (id: number, head_sha = HEAD) => ({ id, head_sha, conclusion: 'action_required' });

it('refuses every action when the head moved or the PR is closed', async () => {
  for (const [state, text] of [
    [{ headRefOid: OTHER }, 'New commits were pushed'],
    [{ state: 'CLOSED' }, 'closed'],
    [{ state: 'MERGED' }, 'already merged'],
  ] as const) {
    const { client, writes } = setup({ pulls: () => pull(state), runs: [held(1)] });
    const results = [
      await approveWorkflowRuns(client, ref()),
      await rerunFailedRuns(client, ref()),
      await mergePullRequest(client, ref(), 'squash'),
      ...(await mergeMany(client, [ref()], 'squash')),
    ];
    for (const result of results) {
      expect(result).toEqual({ ref: { owner: 'me', repo: 'app', number: 1 }, ok: false, message: expect.stringContaining(text) });
    }
    expect(writes).toEqual([]);
  }
});

it('approves the held runs of the pinned commit only', async () => {
  const { client, writes } = setup({ runs: [held(1), held(2, OTHER), held(3)] });
  expect(await approveWorkflowRuns(client, ref())).toMatchObject({ ok: true, message: 'Approved 2 of 2 workflow runs.' });
  expect(writes).toEqual(['approve 1', 'approve 3']);
  expect(await approveWorkflowRuns(setup().client, ref())).toMatchObject({ ok: false });
});

it('reports partial failures without leaking a token', async () => {
  const { client, writes } = setup({
    runs: [held(1), held(2), held(3)],
    onWrite: (_route, { run_id }) => {
      if (run_id === 1) throw new Error('This run is not from a fork pull request');
      if (run_id === 2) throw new Error('Forbidden for ghp_secret1');
    },
  });
  const { ok, message } = await approveWorkflowRuns(client, ref());
  expect(ok).toBe(false);
  expect(message).toContain('Approved 1 of 3');
  expect(message).toContain('not from a fork');
  expect(message).toContain('Forbidden for [REDACTED]');
  expect(writes).toEqual(['approve 3']);
});

it('re-runs the newest failed run of each workflow', async () => {
  const run = (id: number, workflow_id: number, conclusion: string) => ({ id, workflow_id, conclusion, event: 'push', head_sha: HEAD });
  const { client, writes } = setup({ runs: [run(5, 1, 'failure'), run(4, 1, 'cancelled'), run(3, 2, 'success'), run(2, 2, 'failure')] });
  expect(await rerunFailedRuns(client, ref())).toMatchObject({ ok: true });
  expect(writes).toEqual(['rerun-failed-jobs 5']);
});

it.each<[string, any, any[], string]>([
  ['draft', { isDraft: true }, [], 'draft'],
  ['changes requested', { reviewDecision: 'CHANGES_REQUESTED' }, [], 'Changes were requested'],
  ['conflicts', { mergeable: 'CONFLICTING' }, [], 'conflicts with main'],
  ['failed CI', { checks: rollup('FAILURE') }, [], 'CI failed'],
  ['pending CI', { checks: rollup('ACTION_REQUIRED') }, [], 'not finished'],
  ['held runs', {}, [held(1)], 'waiting for approval'],
  ['no checks', { checks: null }, [], 'No checks ran'],
  ['unreadable checks', { checks: rollup('SOMETHING_NEW') }, [], 'could not read'],
  ['mergeability that stays unknown', { mergeable: 'UNKNOWN' }, [], 'still checking'],
])('does not merge with %s', async (_name, state, runs, text) => {
  const { client, writes } = setup({ pulls: () => pull(state), runs });
  const result = await mergePullRequest(client, ref(), 'squash', false, sleep);
  expect(result).toMatchObject({ ok: false, message: expect.stringContaining(text) });
  expect(writes).toEqual([]);
});

it('merges the pinned commit, and without checks only when allowed', async () => {
  const onWrite = vi.fn();
  const { client } = setup({ pulls: () => pull({ checks: null }), onWrite });
  expect(await mergePullRequest(client, ref(), 'rebase', true)).toMatchObject({ ok: true });
  expect(onWrite.mock.calls[0][1]).toMatchObject({ sha: HEAD, merge_method: 'rebase', pull_number: 1 });
});

it('lists the allowed methods instead of picking another one', async () => {
  const { client, writes } = setup();
  const { ok, message } = await mergePullRequest(client, ref(), 'merge');
  expect(ok).toBe(false);
  expect(message).toContain('Allowed: squash, rebase');
  expect(writes).toEqual([]);
});

it('merges bots one by one, waits for mergeability and continues after failures', async () => {
  const reads = new Map<number, number>();
  const { client, writes } = setup({
    pulls: (number) => {
      reads.set(number, (reads.get(number) || 0) + 1);
      if (number === 2) return pull({ author: { __typename: 'User', login: 'contributor' } });
      if (number === 3) return pull({ author: { __typename: 'Bot', login: 'some-app' } });
      if (number === 5) return pull({ mergeable: reads.get(5)! < 3 ? 'UNKNOWN' : 'MERGEABLE' });
      return pull();
    },
    onWrite: (_route, { pull_number }) => {
      if (pull_number === 4) throw Object.assign(new Error('Head branch was modified'), { status: 409 });
    },
  });
  const results = await mergeMany(client, [1, 2, 3, 4, 5].map(ref), 'squash', sleep);
  expect(results.map((r) => r.ok)).toEqual([true, false, false, false, true]);
  expect(results[1].message).toContain('Only dependency bot');
  expect(results[3].message).toContain('Head branch was modified');
  expect(writes).toEqual(['merge 1', 'merge 5']);
});

it('merges nothing when more than 25 are requested', async () => {
  const { client } = setup();
  const results = await mergeMany(client, Array.from({ length: 26 }, (_, i) => ref(i + 1)), 'squash');
  expect(results.every((r) => !r.ok)).toBe(true);
  expect(client.graphql).not.toHaveBeenCalled();
});
