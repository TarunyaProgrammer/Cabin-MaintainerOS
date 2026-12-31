import { describe, expect, it, vi } from 'vitest';
import { decideNextAction, fetchInbox, isSensitiveFile, NextActionInput } from '../src/index';

const HEAD = 'a'.repeat(40);
const OLD = 'b'.repeat(40);

const checks = (conclusion: string | null, oid = HEAD) => ({
  nodes: [
    {
      commit: {
        oid,
        statusCheckRollup: conclusion && {
          state: conclusion,
          contexts: { pageInfo: {}, nodes: [{ __typename: 'CheckRun', status: 'COMPLETED', conclusion }] },
        },
      },
    },
  ],
});

const node = (number: number, overrides: Record<string, unknown> = {}) => ({
  number,
  title: `PR ${number}`,
  url: `https://github.com/me/app/pull/${number}`,
  state: 'OPEN',
  isDraft: false,
  changedFiles: 1,
  mergeable: 'MERGEABLE',
  reviewDecision: null,
  authorAssociation: 'FIRST_TIME_CONTRIBUTOR',
  headRefOid: HEAD,
  baseRefName: 'main',
  author: { __typename: 'User', login: 'contributor' },
  repository: { name: 'app', owner: { login: 'me' } },
  files: { nodes: [{ path: 'src/a.ts' }] },
  latestOpinionatedReviews: { nodes: [] },
  headCommit: checks('SUCCESS'),
  ...overrides,
});

const page = (nodes: unknown[], endCursor: string | null = null) => ({
  search: { issueCount: nodes.length, pageInfo: { hasNextPage: !!endCursor, endCursor }, nodes },
});

function clientWith(pages: (object | Error)[], runs: (params: any) => any[] = () => []) {
  const graphql = vi.fn(async (query: string) => {
    if (query.includes('CabinViewer')) return { viewer: { login: 'me' } };
    const next = pages.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  const request = vi.fn(async (_route: string, params: any) => ({ data: { workflow_runs: runs(params) } }));
  return { client: { graphql, request } as any, graphql, request };
}

const ready: NextActionInput = {
  author: 'contributor',
  isDraft: false,
  baseRef: 'main',
  ciStatus: 'passed',
  mergeable: 'mergeable',
  reviewDecision: 'none',
  sensitiveFiles: [],
  filesTruncated: false,
  isFirstTimeContributor: false,
  runsAwaitingApproval: [],
  isOwnPullRequest: false,
  pushedSinceReview: false,
};

describe('decideNextAction', () => {
  it.each<[string, Partial<NextActionInput>, string]>([
    ['draft before anything else', { isDraft: true, runsAwaitingApproval: [1] }, 'draft'],
    ['held runs before conflicts', { runsAwaitingApproval: [1], mergeable: 'conflicting' }, 'approve_ci'],
    ['conflicts', { mergeable: 'conflicting', reviewDecision: 'approved' }, 'waiting_on_contributor'],
    ['changes requested', { reviewDecision: 'changes_requested' }, 'waiting_on_contributor'],
    ['changes requested, then a push', { reviewDecision: 'changes_requested', pushedSinceReview: true }, 'review'],
    ['failed CI', { ciStatus: 'failed', reviewDecision: 'approved' }, 'waiting_on_contributor'],
    ['pending CI', { ciStatus: 'pending', reviewDecision: 'approved' }, 'waiting_on_ci'],
    ['approved', { reviewDecision: 'approved' }, 'merge'],
    ['approved without checks', { reviewDecision: 'approved', ciStatus: 'unknown' }, 'merge'],
    ['approved, then a push', { reviewDecision: 'approved', pushedSinceReview: true }, 'review'],
    ['approved, mergeability unknown', { reviewDecision: 'approved', mergeable: 'unknown' }, 'review'],
    ['dependency bot', { author: 'dependabot[bot]' }, 'merge'],
    ['dependency bot without checks', { author: 'dependabot[bot]', ciStatus: 'unknown' }, 'review'],
    ['any other bot', { author: 'some-app[bot]' }, 'review'],
    ['own PR', { isOwnPullRequest: true }, 'merge'],
    ['own PR without checks', { isOwnPullRequest: true, ciStatus: 'unknown' }, 'review'],
    ['everything else', {}, 'review'],
  ])('%s', (_name, overrides, expected) => {
    const { action, reason } = decideNextAction({ ...ready, ...overrides });
    expect(action).toBe(expected);
    expect(reason).toMatch(/\.$/);
  });

  it('names sensitive files and an incomplete file list before CI is approved', () => {
    const { reason } = decideNextAction({
      ...ready,
      runsAwaitingApproval: [1, 2],
      sensitiveFiles: ['package.json', 'a.sh', 'b.sh', 'c.sh'],
      filesTruncated: true,
    });
    expect(reason).toContain('2 workflow runs need your approval');
    expect(reason).toContain('package.json, a.sh, b.sh and 1 more');
    expect(reason).toContain('file list is incomplete');
  });
});

it('recognises files that can affect CI, installs or releases', () => {
  const sensitive = [
    '.github/workflows/ci.yml', 'package.json', 'packages/a/package.json', 'yarn.lock', 'pnpm-lock.yaml', 'vite.config.ts',
    'x/tailwind.config.cjs', 'scripts/release.js', 'justfile', 'Makefile', 'Dockerfile', 'lefthook.yml', '.husky/pre-commit',
    '.npmrc', 'tools/build.sh', '.gitattributes', '.gitmodules', 'docs/CODEOWNERS', 'App.xcodeproj/project.pbxproj',
  ];
  expect(sensitive.filter((path) => !isSensitiveFile(path))).toEqual([]);
  expect(['src/config.ts', 'README.md', 'src/scripts.ts', 'docs/github/a.md'].filter(isSensitiveFile)).toEqual([]);
});

describe('fetchInbox', () => {
  it('matches held runs to the current head only and never calls such a PR passed', async () => {
    const { client, request } = clientWith(
      [page([node(1), node(2, { headRefOid: OLD, headCommit: checks('SUCCESS', OLD) })], 'next'), page([node(3, { headRefOid: 'c'.repeat(40) })])],
      () => [
        { id: 11, head_sha: HEAD },
        { id: 12, head_sha: 'd'.repeat(40) },
      ]
    );
    const { items, warnings } = await fetchInbox(client);
    expect(items.map((i) => [i.number, i.runsAwaitingApproval, i.ciStatus, i.nextAction])).toEqual([
      [1, [11], 'pending', 'approve_ci'],
      [2, [], 'passed', 'review'],
      [3, [], 'pending', 'waiting_on_ci'], // its checks belong to an older commit
    ]);
    expect(warnings).toEqual([]);
    expect(request).toHaveBeenCalledOnce();
  });

  it('includes own PRs and drafts without looking up their runs, and drops closed ones', async () => {
    const { client, request } = clientWith([
      page([node(1, { author: { login: 'me' } }), node(2, { isDraft: true }), node(3, { state: 'MERGED' })]),
    ]);
    const { items } = await fetchInbox(client);
    expect(items.map((i) => i.nextAction)).toEqual(['merge', 'draft']);
    expect(request).not.toHaveBeenCalled();
  });

  it('turns a failing repository and partial errors into warnings', async () => {
    const partial = Object.assign(new Error('partial'), {
      errors: [{ message: 'No access for ghp_secret1', path: ['search', 'nodes', 0, 'files'] }],
      data: page([node(1, { files: null }), node(2, { repository: { name: 'other', owner: { login: 'me' } } })]),
    });
    const { client } = clientWith([partial], ({ repo }) => {
      if (repo === 'other') throw new Error('Not Found');
      return [];
    });
    const { items, warnings } = await fetchInbox(client);
    expect(items).toHaveLength(2);
    expect(items[0].filesTruncated).toBe(true);
    expect(warnings).toEqual([
      { repository: 'me/app', message: 'No access for [REDACTED]' },
      { repository: 'me/other', message: expect.stringContaining('Not Found') },
    ]);
  });

  it('throws when nothing usable came back', async () => {
    await expect(fetchInbox(clientWith([new Error('Bad credentials')]).client)).rejects.toThrow('Bad credentials');
    const empty = Object.assign(new Error('partial'), { errors: [{ message: 'Timeout' }], data: page([null]) });
    await expect(fetchInbox(clientWith([empty]).client)).rejects.toThrow('Timeout');
  });

  it('compares reviews with the head commit when GitHub reports no decision', async () => {
    const review = (state: string, oid: string) => ({
      latestOpinionatedReviews: { nodes: [{ state, submittedAt: '2026-01-01T00:00:00Z', commit: { oid } }] },
    });
    const { client } = clientWith([
      page([
        node(1, review('CHANGES_REQUESTED', HEAD)),
        node(2, review('CHANGES_REQUESTED', OLD)),
        node(3, review('APPROVED', HEAD)),
        node(4, review('APPROVED', OLD)),
      ]),
    ]);
    const { items } = await fetchInbox(client);
    expect(items.map((i) => i.nextAction)).toEqual(['waiting_on_contributor', 'review', 'merge', 'review']);
  });
});
