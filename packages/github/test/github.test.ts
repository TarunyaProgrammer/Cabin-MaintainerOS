import { afterEach, describe, expect, it, vi } from 'vitest';
import { Octokit } from 'octokit';
import { createSafeLog, GitHubService } from '../src/index';

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

const headCommit = (statusCheckRollup: unknown) => ({ nodes: [{ commit: { statusCheckRollup } }] });
const checkRuns = (...conclusions: (string | null)[]) =>
  headCommit({
    state: 'FAILURE',
    contexts: {
      pageInfo: { hasNextPage: false },
      nodes: conclusions.map((conclusion) => ({
        __typename: 'CheckRun',
        status: conclusion ? 'COMPLETED' : 'IN_PROGRESS',
        conclusion,
      })),
    },
  });

function node(number: number, overrides: Record<string, unknown> = {}) {
  return {
    number,
    title: `PR ${number}`,
    body: null,
    createdAt: ago(5),
    updatedAt: ago(1),
    mergeable: 'MERGEABLE',
    headRefName: 'feature',
    baseRefName: 'main',
    author: { __typename: 'User', login: 'contributor', avatarUrl: 'https://a.example/x.png' },
    repository: { name: 'app', owner: { login: 'other-org' } },
    labels: { nodes: [{ name: 'bug' }] },
    assignees: { nodes: [] },
    reviewRequests: { nodes: [] },
    reviews: { nodes: [] },
    comments: { nodes: [] },
    commits: { nodes: [] },
    headCommit: checkRuns('SUCCESS'),
    ...overrides,
  };
}

const page = (nodes: unknown[], endCursor: string | null = null) => ({
  data: { search: { pageInfo: { hasNextPage: !!endCursor, endCursor }, nodes } },
});

type Responder = (request: { url: URL; body: any }) => { status?: number; body: unknown; headers?: Record<string, string> };

/** A real Octokit whose network layer is replaced, so its pagination and error handling are exercised. */
function serviceWith(respond: Responder) {
  const fetch = async (url: string, init: any) => {
    const { status = 200, body, headers = {} } = respond({
      url: new URL(url),
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    });
  };
  const octokit = new Octokit({ auth: 'test', request: { fetch }, retry: { enabled: false }, throttle: { enabled: false } });
  return new GitHubService('test', octokit);
}

function searchService(involved: Responder, owned: Responder = () => ({ body: page([]) })) {
  return serviceWith((request) => {
    if (request.body.query.includes('CabinViewer')) return { body: { data: { viewer: { login: 'me' } } } };
    return request.body.variables.searchQuery.includes('user:me') ? owned(request) : involved(request);
  });
}

const numbers = async (service: GitHubService) => (await service.fetchAssignedReviews()).map((pr) => pr.prNumber);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fetchAssignedReviews', () => {
  it('maps fields, mergeability and bot authors', async () => {
    const prs = await searchService(() => ({
      body: page([
        node(1),
        node(2, { mergeable: 'CONFLICTING' }),
        node(3, { mergeable: 'UNKNOWN', author: { __typename: 'Bot', login: 'dependabot' } }),
        node(4, { author: null }),
      ]),
    })).fetchAssignedReviews();

    expect(prs[0]).toMatchObject({
      id: 'other-org/app/1',
      author: 'contributor',
      labels: ['bug'],
      ciStatus: 'passed',
      branchName: 'feature',
      targetBranch: 'main',
      description: '',
    });
    expect(prs.map((pr) => pr.mergeConflictStatus)).toEqual(['passed', 'failed', 'pending', 'passed']);
    expect(prs.map((pr) => pr.author)).toEqual(['contributor', 'contributor', 'dependabot[bot]', 'unknown']);
  });

  it.each([
    ['waiting for approval', checkRuns('SUCCESS', 'ACTION_REQUIRED'), 'pending'],
    ['stale', checkRuns('STALE'), 'pending'],
    ['running', checkRuns('SUCCESS', null), 'pending'],
    ['cancelled', checkRuns('SUCCESS', 'CANCELLED'), 'failed'],
    ['startup failure', checkRuns('STARTUP_FAILURE', null), 'failed'],
    ['unrecognised', checkRuns('SUCCESS', 'BRAND_NEW'), 'unknown'],
    ['neutral and skipped', checkRuns('NEUTRAL', 'SKIPPED'), 'passed'],
    ['commit status', headCommit({ contexts: { nodes: [{ __typename: 'StatusContext', state: 'ERROR' }] } }), 'failed'],
    ['unreadable contexts', headCommit({ state: 'SUCCESS', contexts: null }), 'passed'],
    ['no checks', headCommit(null), 'unknown'],
  ])('maps CI: %s', async (_name, head, expected) => {
    const prs = await searchService(() => ({ body: page([node(1, { headCommit: head })]) })).fetchAssignedReviews();
    expect(prs[0].ciStatus).toBe(expected);
  });

  it('applies the freshness and stale rules, but always keeps PRs on owned repositories', async () => {
    const mine = { login: 'me' };
    const old = { createdAt: ago(90) };
    const myComment = (days: number) => ({ comments: { nodes: [{ createdAt: ago(days), author: mine }] } });
    const service = searchService(
      () => ({
        body: page([
          node(1, myComment(1)), // I acted last
          node(2, { ...myComment(3), reviews: { nodes: [{ submittedAt: ago(2), author: { login: 'x' } }] } }),
          node(3, old),
          node(4, { ...old, assignees: { nodes: [mine] } }),
          node(5, { ...myComment(1), reviewRequests: { nodes: [{ requestedReviewer: mine }] } }),
        ]),
      }),
      () => ({ body: page([node(6, { ...old, ...myComment(80), repository: { name: 'mine', owner: { login: 'Me' } } })]) })
    );
    expect(await numbers(service)).toEqual([2, 4, 5, 6]);
  });

  it('follows pages and removes duplicates between the searches', async () => {
    const service = searchService(
      ({ body }) => ({ body: body.variables.cursor ? page([node(2)]) : page([node(1)], 'next') }),
      () => ({ body: page([node(2), node(3)]) })
    );
    expect(await numbers(service)).toEqual([1, 2, 3]);
  });

  it('keeps good nodes when a response has partial errors', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const service = searchService(() => ({
      body: { ...page([null, node(1, { headCommit: null })]), errors: [{ message: 'SAML enforcement' }] },
    }));
    expect(await numbers(service)).toEqual([1]);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('throws when nothing usable came back', async () => {
    const onlyErrors = searchService(() => ({ body: { ...page([null]), errors: [{ message: 'no access' }] } }));
    await expect(onlyErrors.fetchAssignedReviews()).rejects.toThrow('no access');

    const noData = searchService(() => ({ body: { data: null, errors: [{ message: 'timeout' }] } }));
    await expect(noData.fetchAssignedReviews()).rejects.toThrow('timeout');

    const oneSearchDown = searchService(
      () => ({ body: page([node(1)]) }),
      () => ({ status: 502, body: { message: 'Bad gateway' } })
    );
    await expect(oneSearchDown.fetchAssignedReviews()).rejects.toThrow('Bad gateway');
  });
});

describe('fetchReviewThreads', () => {
  it('collects every page', async () => {
    const service = serviceWith(({ body }) => {
      const second = !!body.variables.cursor;
      const reviewThreads = {
        pageInfo: { hasNextPage: !second, endCursor: second ? null : 'next' },
        nodes: [{ isResolved: second }],
      };
      return { body: { data: { repository: { pullRequest: { reviewThreads } } } } };
    });
    expect(await service.fetchReviewThreads('o', 'r', 1)).toEqual([{ isResolved: false }, { isResolved: true }]);
  });

  it('throws when the PR does not exist', async () => {
    const service = serviceWith(() => ({ body: { data: { repository: { pullRequest: null } } } }));
    await expect(service.fetchReviewThreads('o', 'r', 9)).rejects.toThrow('o/r#9 was not found');
  });
});

describe('REST lists', () => {
  const paged = (url: URL, wrap: (items: number[]) => unknown) => {
    expect(url.searchParams.get('per_page')).toBe('100');
    const second = url.searchParams.get('page') === '2';
    const next = new URL(url);
    next.searchParams.set('page', '2');
    const headers: Record<string, string> = second ? {} : { link: `<${next}>; rel="next"` };
    return { body: wrap([second ? 2 : 1]), headers };
  };

  it('reads all pages of files, commits, comments and labels', async () => {
    const service = serviceWith(({ url }) => paged(url, (items) => items.map((id) => ({ id, name: `l${id}` }))));
    expect(await service.fetchChangedFiles('o', 'r', 1)).toHaveLength(2);
    expect(await service.fetchPRCommits('o', 'r', 1)).toHaveLength(2);
    expect(await service.getRepoLabels('o', 'r')).toEqual(['l1', 'l2']);
    const comments = await service.fetchPRComments('o', 'r', 1);
    expect(Object.values(comments).map((list) => list.length)).toEqual([2, 2, 2]);
  });

  it('merges all pages of check runs and commit statuses', async () => {
    const service = serviceWith(({ url }) =>
      paged(url, (items) =>
        url.pathname.endsWith('/status')
          ? { url: 'x', state: 'success', total_count: 2, statuses: items.map((id) => ({ id })) }
          : { total_count: 2, check_runs: items.map((id) => ({ id })) }
      )
    );
    const { checks, status } = await service.fetchPRChecks('o', 'r', 'sha');
    expect(checks.check_runs.map((run) => run.id)).toEqual([1, 2]);
    expect(status.statuses.map((s) => s.id)).toEqual([1, 2]);
  });
});

it('never logs tokens', () => {
  const lines: string[] = [];
  const sink = { warn: (...a: unknown[]) => lines.push(a.join(' ')), error: (...a: unknown[]) => lines.push(a.join(' ')) };
  const log = createSafeLog('custom-secret', sink);
  log.warn('used custom-secret', { headers: { authorization: 'custom-secret' } });
  log.error(new Error('failed with ghp_abc123 and github_pat_11_x'));
  expect(lines).toHaveLength(2);
  expect(lines.join('\n')).not.toMatch(/custom-secret|ghp_abc123|github_pat_11/);
});
