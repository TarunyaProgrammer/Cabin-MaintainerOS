import { expect, it, vi } from 'vitest';
import { fetchWorkspace } from '../src/index';

const NOW = new Date('2026-06-01T00:00:00Z');

const repo = (name: string, overrides: object = {}) => ({
  name,
  owner: { login: 'me' },
  description: null,
  url: `https://github.com/me/${name}`,
  isPrivate: false,
  isFork: false,
  primaryLanguage: null,
  stargazerCount: 3,
  forkCount: 1,
  createdAt: '2025-01-01T00:00:00Z',
  pushedAt: null,
  openIssues: { totalCount: 4 },
  closedIssues: { totalCount: 5 },
  openPullRequests: { totalCount: 6 },
  ...overrides,
});

const pull = (number: number, overrides: object = {}) => ({
  number,
  title: `PR ${number}`,
  url: `https://github.com/me/app/pull/${number}`,
  createdAt: new Date(NOW.getTime() - number * 1000).toISOString(),
  closedAt: null,
  mergedAt: null,
  author: { __typename: 'User', login: 'ann', avatarUrl: 'https://a' },
  repository: { name: 'app', owner: { login: 'me' } },
  ...overrides,
});

const connection = (nodes: unknown[], endCursor: string | null = null) => ({
  nodes,
  pageInfo: { hasNextPage: !!endCursor, endCursor },
});

function clientWith(repositoryPages: object[], search: (query: string, cursor: string | null) => object) {
  const queries: string[] = [];
  const graphql = vi.fn(async (query: string, variables: any) => {
    if (query.includes('CabinWorkspaceRepositories')) {
      const page: any = repositoryPages.shift();
      if (page instanceof Error) throw page;
      return { viewer: { login: 'me', name: '', avatarUrl: 'https://me', repositories: page } };
    }
    queries.push(variables.searchQuery);
    return { search: search(variables.searchQuery, variables.cursor) };
  });
  return { client: { graphql } as any, queries };
}

const found = (nodes: unknown[], issueCount = nodes.length, cursor: string | null = null) => ({
  issueCount,
  ...connection(nodes, cursor),
});

it('reads every repository page and joins the three history searches without duplicates', async () => {
  const { client, queries } = clientWith(
    [connection([repo('app', { isPrivate: true })], 'next'), connection([repo('fork', { isFork: true }), null])],
    (query, cursor) => {
      if (query.includes('is:open')) return found([pull(9)]);
      if (query.includes('closed:')) return found([pull(7, { closedAt: '2026-01-01T00:00:00Z' })]);
      return cursor ? found([pull(9), pull(2)]) : found([pull(1), pull(3, { author: { __typename: 'Bot', login: 'b' } })], 4, 'c');
    }
  );
  const workspace = await fetchWorkspace(client, NOW);

  expect(workspace.viewer).toEqual({ login: 'me', name: null, avatarUrl: 'https://me' });
  expect(workspace.repositories.map(({ repo }) => repo)).toEqual(['app', 'fork']);
  expect(workspace.repositories[0]).toMatchObject({
    description: '',
    isPrivate: true,
    language: null,
    openIssues: 4,
    closedIssues: 5,
    openPullRequests: 6,
    pushedAt: '2025-01-01T00:00:00Z',
  });
  expect(workspace.pullHistory.map(({ number }) => number)).toEqual([1, 2, 3, 7, 9]);
  expect(workspace.pullHistory[2]).toMatchObject({ author: 'b[bot]', authorIsBot: true, closedAt: null });
  expect(workspace).toMatchObject({ historyTruncated: false, warnings: [], fetchedAt: NOW.toISOString() });
  expect(queries[0]).toBe(
    'is:pr archived:false user:me is:open created:2008-01-01T00:00:00Z..2025-06-01T00:00:00Z'
  );
});

const rangeOf = (query: string) =>
  query.match(/(?:created|closed):(\S+)\.\.(\S+)$/)!.slice(1).map((value) => Date.parse(value));

it('splits a range that holds more than a search can return', async () => {
  const all = Array.from({ length: 2500 }, (_, index) =>
    pull(index + 1, { createdAt: new Date(NOW.getTime() - index * 3 * 3600 * 1000).toISOString() })
  );
  const { client } = clientWith([connection([repo('app')])], (query, cursor) => {
    if (query.includes('is:open') || query.includes('closed:')) return found([]);
    const [from, to] = rangeOf(query);
    const matches = all.filter(({ createdAt }) => Date.parse(createdAt) >= from && Date.parse(createdAt) <= to);
    const start = Number(cursor ?? 0);
    const end = Math.min(start + 100, 1000);
    return found(matches.slice(start, end), matches.length, end < Math.min(matches.length, 1000) ? String(end) : null);
  });
  const workspace = await fetchWorkspace(client, NOW);
  expect(workspace.pullHistory).toHaveLength(2500);
  expect(workspace.historyTruncated).toBe(false);
});

it('says so when the history cannot be read completely', async () => {
  const { client, queries } = clientWith([connection([repo('app')])], () => found([pull(1)], 5000));
  expect((await fetchWorkspace(client, NOW)).historyTruncated).toBe(true);
  expect(queries.length).toBeLessThanOrEqual(60);
});

it('turns unreadable entries into warnings and fails only without any data', async () => {
  const partial = (repositories: object) =>
    Object.assign(new Error('partial'), {
      data: { viewer: { login: 'me', avatarUrl: '', repositories } },
      errors: [{ message: 'Resource not accessible ghp_secret1', path: ['viewer', 'repositories', 'nodes', 0, 'openIssues'] }],
    });
  const readable = clientWith([partial(connection([repo('app', { openIssues: null })]))], () => found([]));
  const workspace = await fetchWorkspace(readable.client, NOW);
  expect(workspace.repositories[0].openIssues).toBe(0);
  expect(workspace.warnings).toEqual([{ repository: 'me/app', message: 'Resource not accessible [REDACTED]' }]);

  const empty = clientWith([partial(connection([null]))], () => found([]));
  await expect(fetchWorkspace(empty.client, NOW)).rejects.toThrow('no usable repositories');
});
