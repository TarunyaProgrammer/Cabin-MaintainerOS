import { describe, expect, it, vi } from 'vitest';
import { fetchActivity } from '../src/index';

const NOW = new Date('2026-06-20T12:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
const iso = (value: string) => value.replace('.000Z', 'Z');

const list = (nodes: any[], page: object = {}) => ({ nodes, pageInfo: { hasNextPage: false, hasPreviousPage: false, endCursor: 'next', ...page } });
const user = (login: string) => ({ __typename: 'User', login });
const comment = (id: string, login: string, hours: number, body = 'Looks good.') => ({
  id,
  url: `https://github.com/me/app/issues/1#${id}`,
  body,
  createdAt: hoursAgo(hours),
  author: user(login),
});
const item = (number: number, overrides: object = {}) => ({
  number,
  title: `Item ${number}`,
  url: `https://github.com/me/app/issues/${number}`,
  body: '',
  createdAt: hoursAgo(900),
  updatedAt: hoursAgo(1),
  closedAt: null,
  author: user('ann'),
  closing: list([]),
  comments: list([]),
  ...overrides,
});
const review = (id: string, login: string, hours: number, overrides: object = {}) => ({
  id,
  url: `https://github.com/me/app/pull/2#${id}`,
  state: 'COMMENTED',
  body: '',
  submittedAt: hoursAgo(hours),
  author: user(login),
  comments: list([]),
  ...overrides,
});

interface Repo {
  issues?: any[] | Error;
  pulls?: any[] | Error;
  page?: object;
}

function read(repos: Record<string, Repo>, cursors: Record<string, string> = {}, isWanted = (_: any) => true) {
  const newest = (items: any[] | Error = []) => list(items instanceof Error ? [{ updatedAt: hoursAgo(1) }] : items.slice(0, 1));
  const graphql = vi.fn(async (query: string, variables: any) => {
    if (query.includes('CabinNewestActivity')) {
      const nodes = Object.entries(repos).map(([name, { issues, pulls }]) => ({
        name,
        owner: { login: 'me' },
        issues: newest(issues),
        pullRequests: newest(pulls),
      }));
      return { viewer: { login: 'me', repositories: list(nodes) } };
    }
    const repo = repos[variables.repo];
    const items = (query.includes('CabinIssueActivity') ? repo.issues : repo.pulls) ?? [];
    if (items instanceof Error) throw items;
    return { repository: { items: list(items, repo.page) } };
  });
  const result = fetchActivity({ graphql } as any, { now: NOW, isWanted, cursorOf: ({ repo }) => cursors[repo] });
  return result.then((activity) => ({ ...activity, graphql, events: activity.repositories.flatMap(({ events }) => events) }));
}

describe('fetchActivity', () => {
  it('lists comments of others, without bots, the user and edits of old comments', async () => {
    const comments = [
      comment('old', 'ann', 50, 'Edited today?'),
      comment('new', 'ann', 3, '> quoted\n\n**Done** `code`'),
      { ...comment('bot', 'helper', 3), author: { __typename: 'Bot', login: 'helper' } },
      comment('own', 'Me', 4),
      { ...comment('gone', '', 2), author: null },
    ];
    const { events } = await read({ app: { issues: [item(1, { comments: list(comments) })] } }, { app: hoursAgo(10) });
    expect(events.map(({ key, actor }) => [key, actor])).toEqual([['new', 'ann'], ['gone', 'ghost']]);
    expect(events[0]).toMatchObject({
      kind: 'new_comment',
      ref: { owner: 'me', repo: 'app', number: 1 },
      itemType: 'issue',
      url: 'https://github.com/me/app/issues/1#new',
      needsReply: false,
    });
    expect(events[0].excerpt).not.toContain('quoted');
  });

  it('marks questions that the user has not answered', async () => {
    const question = 'Which version should I use?';
    const comments = [comment('a', 'ann', 5, question), comment('mine', 'me', 4), comment('b', 'bob', 3, question)];
    const { events, repositories } = await read({ app: { issues: [item(1, { comments: list(comments) })] } });
    expect(events.map(({ key, needsReply }) => [key, needsReply])).toEqual([['a', false], ['b', true]]);
    expect(repositories[0].answers).toEqual([{ ref: { owner: 'me', repo: 'app', number: 1 }, at: hoursAgo(4) }]);
  });

  it('dates inline comments by their review and skips empty reviews', async () => {
    const inline = { id: 'line', url: 'https://github.com/me/app/pull/2#line', body: 'Typo' };
    const reviews = [
      review('envelope', 'ann', 2, { comments: list([inline]) }),
      review('approval', 'bob', 1, { state: 'APPROVED' }),
      review('pending', 'bob', 1, { submittedAt: null }),
    ];
    const { events } = await read({ app: { pulls: [item(2, { reviews: list(reviews) })] } });
    expect(events.map(({ kind, key, at }) => [kind, key, at])).toEqual([
      ['review_comment', 'line', hoursAgo(2)],
      ['review_submitted', 'approval', hoursAgo(1)],
    ]);
  });

  it('reports new, closed and merged items, unless the user did it', async () => {
    const closedBy = (login: string) => ({ closedAt: hoursAgo(2), closing: list([{ url: 'https://github.com/x', actor: user(login) }]) });
    const { events } = await read({
      app: {
        issues: [item(1, { createdAt: hoursAgo(3) }), item(3, closedBy('ann')), item(4, closedBy('me')), item(5, { createdAt: hoursAgo(3), author: user('me') })],
        pulls: [
          item(6, { ...closedBy('bob'), mergedAt: hoursAgo(2), mergedBy: user('bob') }),
          item(7, { ...closedBy('me'), mergedAt: hoursAgo(2), mergedBy: user('me') }),
          item(8, closedBy('ann')),
        ],
      },
    });
    expect(events.map(({ kind, ref }) => [kind, ref.number])).toEqual([
      ['new_issue', 1],
      ['issue_closed', 3],
      ['pull_request_merged', 6],
      ['pull_request_closed', 8],
    ]);
  });

  it('looks back 24 hours at first, and 14 days at most later', async () => {
    const comments = list([400, 300, 30, 20].map((hours) => comment(`c${hours}`, 'ann', hours)));
    const repos = { app: { issues: [item(1, { comments })] } };
    const keys = async (cursors: Record<string, string>) => (await read(repos, cursors)).events.map(({ key }) => key);
    expect(await keys({})).toEqual(['c20']);
    expect(await keys({ app: hoursAgo(72) })).toEqual(['c30', 'c20']);
    expect(await keys({ app: hoursAgo(2000) })).toEqual(['c300', 'c30', 'c20']);
  });

  it('reads only wanted repositories with news, and moves the cursor to the newest change', async () => {
    const { repositories, listed, graphql } = await read(
      { app: { issues: [item(1)] }, quiet: { issues: [item(1, { updatedAt: hoursAgo(40) })] }, off: { issues: [item(1)] } },
      { app: hoursAgo(10), quiet: hoursAgo(40) },
      ({ repo }) => repo !== 'off'
    );
    expect(graphql).toHaveBeenCalledTimes(2);
    expect(repositories.map(({ repo, cursor }) => [repo, cursor])).toEqual([['app', hoursAgo(1)]]);
    expect(listed.map(({ repo }) => repo)).toEqual(['app', 'quiet', 'off']);
  });

  it('reads the last two minutes again, in case GitHub shows an event late', async () => {
    const { repositories } = await read({ app: { issues: [item(1, { updatedAt: NOW.toISOString() })] } }, { app: hoursAgo(1) });
    expect(iso(repositories[0].cursor!)).toBe('2026-06-20T11:58:00Z');
  });

  it('keeps what it got from a repository that failed, without moving its cursor', async () => {
    const { repositories, warnings } = await read({
      bad: { issues: [item(1, { createdAt: hoursAgo(3) })], pulls: new Error('Something broke') },
      good: { issues: [item(1)] },
    });
    expect(repositories.map(({ repo, cursor, events }) => [repo, cursor, events.length])).toEqual([
      ['bad', null, 1],
      ['good', hoursAgo(1), 0],
    ]);
    expect(warnings).toEqual([{ repository: 'me/bad', message: expect.stringContaining('Something broke') }]);
  });

  it('stops after ten pages and says so, also when an item has more comments than it returned', async () => {
    const endless = await read({ app: { issues: [item(1)], page: { hasNextPage: true } } });
    expect(endless.graphql).toHaveBeenCalledTimes(11);
    expect(endless.warnings).toHaveLength(1);
    const busy = list([comment('a', 'ann', 2)], { hasPreviousPage: true });
    const { warnings, repositories } = await read({ app: { issues: [item(1, { comments: busy })] } });
    expect(warnings[0].message).toContain('more activity');
    expect(repositories[0].cursor).toBe(hoursAgo(1));
  });
});
