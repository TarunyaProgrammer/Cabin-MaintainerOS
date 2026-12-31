import { describe, expect, it } from 'vitest';
import type { ContributorSnapshot, InboxItem, InboxSnapshot } from '@cabin/shared';
import {
  claimState,
  detectClaimRequests,
  fetchContributorData,
  findOverlaps,
  IssueFact,
  PullFact,
  summariseContributors,
} from '../src/contributors';

const NOW = new Date('2026-06-30T00:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
const policy = { maxActiveClaims: 2, claimInactiveDays: 7 };
const CLAIM = 'I would like to take this one.';

const comment = (login: string, body: string, days: number, extra = {}) => ({
  login,
  body,
  isBot: false,
  association: 'NONE',
  url: `https://github.com/me/app/issues/1#${login}`,
  createdAt: ago(days),
  ...extra,
});

const issue = (overrides: Partial<IssueFact> = {}): IssueFact => ({
  owner: 'me',
  repo: 'app',
  number: 1,
  title: 'Bug',
  url: 'https://github.com/me/app/issues/1',
  labels: [],
  createdAt: ago(100),
  updatedAt: ago(1),
  assignees: [],
  comments: [],
  assignments: [],
  pulls: [],
  ...overrides,
});

const pull = (login: string, extra = {}) => ({ number: 9, login, isOpen: true, closesIssue: true, at: ago(1), ...extra });

const inboxItem = (number: number, author: string, overrides: Partial<InboxItem> = {}): InboxItem =>
  ({
    owner: 'me',
    repo: 'app',
    number,
    author,
    authorIsBot: false,
    createdAt: ago(3),
    files: [],
    closingIssues: [],
    ...overrides,
  }) as InboxItem;

const inboxOf = (...items: InboxItem[]): InboxSnapshot => ({ items, fetchedAt: ago(0), warnings: [] });

describe('detectClaimRequests', () => {
  const logins = (overrides: Partial<IssueFact>) => detectClaimRequests(issue(overrides), 'me').map((r) => r.login);

  it('keeps one request per person, oldest first', () => {
    const requests = detectClaimRequests(
      issue({ comments: [comment('bob', CLAIM, 3), comment('ann', CLAIM, 5), comment('Ann', 'assign me', 1)] }),
      'me'
    );
    expect(requests.map((r) => [r.login, r.requestedAt])).toEqual([
      ['ann', ago(5)],
      ['bob', ago(3)],
    ]);
  });

  it('ignores the maintainer, bots and people who are assigned', () => {
    const comments = [
      comment('Me', CLAIM, 5),
      comment('boss', CLAIM, 5, { association: 'OWNER' }),
      comment('helper', CLAIM, 5, { isBot: true }),
      comment('ann', CLAIM, 5),
    ];
    expect(logins({ comments })).toEqual(['ann']);
    expect(logins({ comments, assignees: ['Ann'] })).toEqual([]);
  });

  it('drops a request after a withdrawal or an unassignment, until the person asks again', () => {
    const comments = [comment('ann', CLAIM, 9), comment('bob', CLAIM, 9), comment('bob', 'please unassign me', 8)];
    const assignments = [{ login: 'ann', type: 'unassigned' as const, at: ago(2) }];
    expect(logins({ comments, assignments })).toEqual([]);
    expect(logins({ comments: [...comments, comment('ann', CLAIM, 1)], assignments })).toEqual(['ann']);
  });

  it('shortens the excerpt and leaves out quotes', () => {
    const [request] = detectClaimRequests(
      issue({ comments: [comment('ann', `> old text\n${CLAIM} ${'x'.repeat(500)}`, 1)] }),
      'me'
    );
    expect(request.excerpt).toHaveLength(200);
    expect(request.excerpt.startsWith(CLAIM)).toBe(true);
  });
});

describe('claimState', () => {
  const state = (overrides: Partial<IssueFact>) => {
    const facts = issue(overrides);
    return claimState(facts, detectClaimRequests(facts, 'me'), policy, NOW);
  };
  const assigned = { assignees: ['ann'], assignments: [{ login: 'ann', type: 'assigned' as const, at: ago(20) }] };

  it('is null without requests, assignees or pull requests', () => {
    expect(state({ comments: [comment('ann', 'same here', 1)] })).toBeNull();
  });

  it('is in review only while an open PR closes the issue', () => {
    expect(state({ ...assigned, pulls: [pull('bob')] })).toBe('in_review');
    expect(state({ ...assigned, pulls: [pull('bob', { isOpen: false })] })).toBe('inactive');
    expect(state({ ...assigned, pulls: [pull('bob', { closesIssue: false })] })).toBe('inactive');
  });

  it('turns inactive exactly after the configured days', () => {
    const at = (days: number) => state({ ...assigned, comments: [comment('ann', 'progress', days)] });
    expect(at(6.99)).toBe('active');
    expect(at(7)).toBe('inactive');
  });

  it('counts only the activity of assignees', () => {
    expect(state({ ...assigned, comments: [comment('bob', 'any news?', 1)] })).toBe('inactive');
    expect(state({ ...assigned, pulls: [pull('ann', { closesIssue: false, at: ago(30) })] })).toBe('active');
  });

  it('does not call an assignee inactive when GitHub lists no activity at all', () => {
    expect(state({ assignees: ['ann'], updatedAt: ago(2) })).toBe('active');
  });

  it('reports open requests', () => {
    expect(state({ comments: [comment('ann', CLAIM, 1)] })).toBe('unassigned_request');
  });
});

describe('findOverlaps', () => {
  it('finds PRs for the same issue, also by one author, but only within a repository', () => {
    const items = [
      inboxItem(3, 'ann', { closingIssues: [1, 2] }),
      inboxItem(2, 'ann', { closingIssues: [2] }),
      inboxItem(4, 'bob', { closingIssues: [2], repo: 'other' }),
    ];
    expect(findOverlaps(items)).toEqual([
      { owner: 'me', repo: 'app', kind: 'same_issue', pullRequests: [2, 3], shared: ['#2'] },
    ]);
  });

  it('finds shared files between authors, without lockfiles and hotspots', () => {
    const noise = ['package-lock.json', 'web/yarn.lock', 'README.md', 'CHANGELOG.md', 'ui/package.json', 'pnpm-lock.yaml', 'Cargo.lock', 'bun.lockb'];
    const files = [...noise, 'src/b.ts', 'src/a.ts', 'src/block.json'];
    const [overlap, ...rest] = findOverlaps([inboxItem(1, 'ann', { files }), inboxItem(2, 'bob', { files })]);
    expect(rest).toEqual([]);
    expect(overlap).toMatchObject({ kind: 'same_files', shared: ['src/a.ts', 'src/b.ts', 'src/block.json'] });
    expect(findOverlaps([inboxItem(1, 'ann', { files }), inboxItem(2, 'Ann', { files })])).toEqual([]);
    expect(findOverlaps([inboxItem(1, 'ann', { files: noise }), inboxItem(2, 'bob', { files: noise })])).toEqual([]);
  });
});

describe('summariseContributors', () => {
  const fact = (number: number, login: string, state: PullFact['state'], responseHours: number | null): PullFact => ({
    owner: 'me',
    repo: 'app',
    number,
    login,
    isBot: false,
    state,
    createdAt: ago(10),
    lastAuthorActivityAt: ago(5),
    firstResponseAt: responseHours === null ? null : new Date(new Date(ago(10)).getTime() + responseHours * 3_600_000).toISOString(),
  });
  const claim = (number: number, login: string) =>
    ({ owner: 'me', repo: 'app', number, state: 'active', assignees: [login], requests: [], lastActivityAt: ago(2) }) as any;
  const base = { maintainer: 'me', inbox: inboxOf(), claims: [], previous: [], policy };

  it('counts PRs, claims and response times per person, without bots and the maintainer', () => {
    const people = summariseContributors({
      ...base,
      pulls: [
        fact(1, 'ann', 'merged', 2),
        fact(2, 'Ann', 'closed', 10),
        fact(3, 'ann', 'open', 4),
        fact(4, 'ann', 'open', null),
        { ...fact(5, 'renovate', 'open', 1), isBot: true },
        fact(6, 'me', 'open', 1),
      ],
      claims: [claim(1, 'ann'), claim(2, 'ann'), claim(3, 'ann'), claim(4, 'me')],
    });
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({
      login: 'ann',
      mergedCount: 1,
      closedUnmergedCount: 1,
      medianFirstResponseHours: 4,
      overClaimLimit: true,
      firstSeenAt: ago(10),
      lastActiveAt: ago(2),
    });
    expect(people[0].openPullRequests.map((ref) => ref.number)).toEqual([3, 4]);
    expect(people[0].activeClaims).toHaveLength(3);
  });

  it('adds open PRs from the inbox, unless they were closed since', () => {
    const [ann] = summariseContributors({
      ...base,
      pulls: [fact(1, 'ann', 'merged', null)],
      inbox: inboxOf(inboxItem(1, 'ann'), inboxItem(2, 'ann'), inboxItem(3, 'dependabot[bot]', { authorIsBot: true })),
    });
    expect(ann.openPullRequests.map((ref) => ref.number)).toEqual([2]);
    expect(ann.medianFirstResponseHours).toBeNull();
  });

  it('keeps earlier counts when the PR list is missing', () => {
    const previous = summariseContributors({ ...base, pulls: [fact(1, 'ann', 'merged', 2), fact(3, 'ann', 'open', 6)] });
    const people = summariseContributors({ ...base, pulls: null, previous, inbox: { ...inboxOf(), fetchedAt: null } });
    expect(people).toEqual(previous);
  });
});

describe('fetchContributorData', () => {
  const connection = (nodes: unknown[], endCursor: string | null = null) => ({
    pageInfo: { hasNextPage: !!endCursor, endCursor },
    nodes,
  });
  const repoNode = (name: string, open = 1) => ({ name, owner: { login: 'me' }, issues: { totalCount: open } });
  const issueNode = (number: number, overrides = {}) => ({
    number,
    title: `Issue ${number}`,
    url: `https://github.com/me/app/issues/${number}`,
    createdAt: ago(10),
    updatedAt: ago(1),
    labels: { nodes: [] },
    assignees: { nodes: [] },
    comments: {
      nodes: [{ body: CLAIM, url: 'https://x', createdAt: ago(2), authorAssociation: 'NONE', author: { __typename: 'User', login: 'ann' } }],
    },
    closedByPullRequestsReferences: { nodes: [] },
    assignments: { nodes: [] },
    mentions: { nodes: [] },
    ...overrides,
  });
  const pullNode = {
    number: 20,
    state: 'MERGED',
    createdAt: ago(4),
    mergedAt: ago(3),
    author: { __typename: 'User', login: 'ann' },
    mergedBy: { login: 'me' },
    repository: { name: 'app', owner: { login: 'me' } },
    reviews: { nodes: [{ submittedAt: ago(3.5), authorAssociation: 'NONE', author: { login: 'bob' } }] },
    comments: { nodes: [{ createdAt: ago(3.9), authorAssociation: 'NONE', author: { __typename: 'Bot', login: 'ci' } }] },
    recentComments: { nodes: [] },
    commits: { nodes: [] },
  };
  type Answers = { repos?: () => any; issues?: (repo: string, cursor: string | null) => any; pulls?: () => any };
  const clientWith = ({ repos, issues, pulls }: Answers): any => ({
    graphql: async (query: string, variables: any) => {
      if (query.includes('CabinOwnedRepositories')) {
        return { viewer: { login: 'me', repositories: (repos ?? (() => connection([repoNode('app'), repoNode('empty', 0)])))() } };
      }
      if (query.includes('CabinOpenIssues')) {
        return { repository: { issues: (issues ?? (() => connection([issueNode(1)])))(variables.repo, variables.cursor) } };
      }
      return { search: { issueCount: 1, ...(pulls ?? (() => connection([pullNode])))() } };
    },
  });
  const fail = (message: string) => () => {
    throw new Error(message);
  };
  const run = (answers: Answers, previous: ContributorSnapshot | null = null, inbox = inboxOf()) =>
    fetchContributorData(clientWith(answers), inbox, policy, previous, NOW);

  it('reads every page and skips repositories without open issues', async () => {
    const asked: string[] = [];
    const result = await run({
      issues: (repo, cursor) => {
        asked.push(`${repo}:${cursor}`);
        return cursor ? connection([issueNode(2)]) : connection([issueNode(1)], 'next');
      },
    });
    expect(asked).toEqual(['app:null', 'app:next']);
    expect(result.claims.map((c) => [c.number, c.state])).toEqual([
      [1, 'unassigned_request'],
      [2, 'unassigned_request'],
    ]);
    expect(result.contributors[0]).toMatchObject({ login: 'ann', mergedCount: 1, medianFirstResponseHours: 24 });
    expect(result).toMatchObject({ warnings: [], fetchedAt: NOW.toISOString() });
  });

  it('keeps earlier claims of a repository that fails, with a warning', async () => {
    const repos = () => connection([repoNode('app'), repoNode('other')]);
    const previous = await run({ repos });
    const result = await run(
      { repos, issues: (repo) => (repo === 'other' ? fail('timeout ghp_secret123')() : connection([])) },
      previous
    );
    expect(result.claims.map((c) => c.repo)).toEqual(['other']);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0].repository).toBe('me/other');
    expect(result.warnings[0].message).toContain('timeout [REDACTED]');
  });

  it('keeps earlier claims for entries that GitHub returns without data', async () => {
    const previous = await run({ issues: () => connection([issueNode(1), issueNode(2)]) });
    const partial = () => {
      throw Object.assign(new Error('partial'), {
        errors: [{ message: 'timed out' }],
        data: { repository: { issues: connection([issueNode(1), issueNode(2, { comments: null })]) } },
      });
    };
    const result = await run({ issues: partial }, previous);
    expect(result.claims.map((c) => c.number)).toEqual([1, 2]);
    expect(result.warnings[0].message).toContain('timed out');
  });

  it('keeps earlier counts when the PR search fails', async () => {
    const previous = await run({});
    const withoutPulls = await run({ pulls: fail('search down') }, previous);
    expect(withoutPulls.contributors[0].mergedCount).toBe(1);
    expect(withoutPulls.warnings).toHaveLength(1);
  });

  it('keeps earlier overlaps when there is no inbox data', async () => {
    const previous = await run({}, null, inboxOf(inboxItem(1, 'a', { closingIssues: [5] }), inboxItem(2, 'b', { closingIssues: [5] })));
    expect(previous.overlaps).toHaveLength(1);
    const result = await run({}, previous, { items: [], fetchedAt: null, warnings: [] });
    expect(result.overlaps).toEqual(previous.overlaps);
  });

  it('throws when nothing could be read', async () => {
    await expect(run({ repos: fail('Bad credentials') })).rejects.toThrow('Bad credentials');
    await expect(run({ issues: fail('rate limit'), pulls: fail('rate limit') })).rejects.toThrow('rate limit');
  });

  it('does not reuse data of another account', async () => {
    const previous = await run({});
    previous.claims = previous.claims.map((claim) => ({ ...claim, owner: 'someone' }));
    const result = await run({ issues: fail('timeout') }, previous);
    expect(result.claims).toEqual([]);
  });

  it('omits issues the maintainer keeps for themselves', async () => {
    const own = issueNode(1, { assignees: { nodes: [{ login: 'me' }] }, comments: { nodes: [] } });
    expect((await run({ issues: () => connection([own]) })).claims).toEqual([]);
  });
});
