import { describe, expect, it, vi } from 'vitest';
import type { IssueSnapshot } from '@cabin/shared';
import { asksMaintainer } from '../src/claim-text';
import { fetchContributorData } from '../src/contributors';
import { readOpenIssues } from '../src/issue-facts';
import { fetchIssueTemplates } from '../src/issue-templates';
import { decideStage, fetchIssueDetail, fetchIssueOptions, fetchIssues, readPriority, StageFacts } from '../src/issues';

const NOW = new Date('2026-06-30T00:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
const policy = { maxActiveClaims: 2, claimInactiveDays: 7 };
const CLAIM = 'I would like to take this one.';
const QUESTION = 'Which file should I change?';

const comment = (login: string, body: string, days: number, extra = {}) => ({
  login, body, isBot: false, association: 'NONE', url: 'https://x', createdAt: ago(days), ...extra,
});
const pull = (login: string, extra = {}) => ({
  number: 9, login, title: 'Fix', url: 'https://x', isDraft: false, isOpen: true, closesIssue: true, at: ago(1), ...extra,
});
const facts = (overrides: Partial<StageFacts> = {}): StageFacts => ({
  owner: 'me', repo: 'app', number: 1, title: 'Bug', url: 'https://x', labels: [], createdAt: ago(100), updatedAt: ago(1),
  assignees: [], comments: [], assignments: [], pulls: [], maintainer: 'me', ...overrides,
});
const decide = (overrides: Partial<StageFacts>) => decideStage(facts(overrides), policy, NOW);
const assigned = (login: string, days: number) => ({
  assignees: [login],
  assignments: [{ login, type: 'assigned' as const, at: ago(days) }],
});

describe('decideStage', () => {
  it.each<[string, Partial<StageFacts>, string, string]>([
    ['nothing happened', {}, 'free', 'Nobody is working on this.'],
    ['one request', { comments: [comment('ann', CLAIM, 1)] }, 'needs_you', '@ann asked to work on this.'],
    ['two requests', { comments: [comment('ann', CLAIM, 1), comment('bob', CLAIM, 1)] }, 'needs_you', '2 people asked to work on this.'],
    ['a remark', { comments: [comment('ann', 'Same here.', 1)] }, 'free', 'Nobody is working on this.'],
    ['an active assignee', assigned('ann', 6), 'in_progress', '@ann is working on it.'],
    ['a quiet assignee', assigned('ann', 7), 'needs_you', '@ann has been quiet for 7 days.'],
    ['a quiet maintainer', assigned('Me', 8), 'needs_you', 'You have been quiet for 8 days.'],
    ['a quiet assignee whose PR only mentions it', { ...assigned('ann', 9), pulls: [pull('ann', { closesIssue: false, at: ago(9) })] }, 'in_progress', '@ann is working on it.'],
    ['an open PR', { ...assigned('ann', 30), pulls: [pull('ann')] }, 'in_review', 'Pull request #9 closes this issue.'],
    ['a draft PR', { pulls: [pull('ann', { isDraft: true })] }, 'in_progress', 'Pull request #9 is still a draft.'],
    ['a draft and a ready PR', { pulls: [pull('ann', { isDraft: true }), pull('bob', { number: 10 })] }, 'in_review', 'Pull request #10 closes this issue.'],
    ['a closed PR', { pulls: [pull('ann', { isOpen: false })] }, 'free', 'Nobody is working on this.'],
    ['an open PR whose author only asked for it', { comments: [comment('ann', CLAIM, 2)], pulls: [pull('ann')] }, 'in_review', 'Pull request #9 closes this issue.'],
    ['a question on an open PR', { comments: [comment('ann', QUESTION, 2)], pulls: [pull('ann')] }, 'needs_you', '@ann is waiting for an answer.'],
    ['a question by an active assignee', { ...assigned('ann', 3), comments: [comment('ann', QUESTION, 2)] }, 'needs_you', '@ann is waiting for an answer.'],
  ])('%s', (_name, overrides, stage, reason) => {
    expect(decide(overrides)).toMatchObject({ stage, reason });
  });

  it('reports idle days only for assigned issues', () => {
    expect(decide({}).idleDays).toBeNull();
    expect(decide(assigned('ann', 3)).idleDays).toBe(3);
  });
});

describe('awaitingReply', () => {
  const awaiting = (...comments: ReturnType<typeof comment>[]) => decide({ comments }).awaitingReply;

  it('needs a question by somebody else that no maintainer answered', () => {
    expect(awaiting(comment('ann', QUESTION, 2))).toBe(true);
    expect(awaiting(comment('ann', QUESTION, 2), comment('me', 'main.ts', 1))).toBe(false);
    expect(awaiting(comment('ann', QUESTION, 2), comment('kim', 'main.ts', 1, { association: 'COLLABORATOR' }))).toBe(false);
    expect(awaiting(comment('me', QUESTION, 2))).toBe(false);
    expect(awaiting(comment('ci', QUESTION, 2, { isBot: true }))).toBe(false);
    expect(awaiting(comment('ann', QUESTION, 2), comment('ann', 'Never mind, found it.', 1))).toBe(false);
  });

  it('is not hidden by a later bot comment or a request', () => {
    expect(awaiting(comment('ann', QUESTION, 3), comment('ci', 'Stale.', 2, { isBot: true }), comment('bob', CLAIM, 1))).toBe(true);
  });

  it.each([
    ['Can I work on this?', false],
    ['Hi @me! Can you assign this to me?', false],
    ['Is this issue still open? I would like to work on it.', false],
    ['I would like to work on this. Should it support iOS 15 too?', true],
    ['@me I pushed the change', true],
    ['mail@me.example is down', false],
    ['cc @me-too', false],
    ['> Which file?\nmain.ts', false],
    ['See https://example.com/?a=1', false],
  ])('%s -> %s', (body, expected) => {
    expect(asksMaintainer(body, 'ann', 'me', 1)).toBe(expected);
  });
});

it('reads the priority from common label styles', () => {
  const priorities = [['priority: high'], ['P2'], ['low-priority'], ['Priority/Critical', 'priority: low'], ['bug', 'high contrast'], []];
  expect(priorities.map(readPriority)).toEqual(['high', 'medium', 'low', 'high', null, null]);
});

const page = (nodes: any[], endCursor: string | null = null) => ({ pageInfo: { hasNextPage: !!endCursor, endCursor }, nodes });
const user = (login: string) => ({ __typename: 'User', login, avatarUrl: `https://a/${login}` });
const issueNode = (number: number, overrides = {}) => ({
  number, title: `Issue ${number}`, url: `https://x/${number}`, createdAt: ago(10), updatedAt: ago(1),
  author: user('me'), milestone: { number: 3, title: 'v1', dueOn: null },
  labels: { nodes: [{ name: 'priority: high', color: 'ff0000' }] },
  assignees: { nodes: [] },
  comments: { totalCount: 40, nodes: [{ databaseId: 5, body: CLAIM, url: 'https://x', createdAt: ago(2), authorAssociation: 'NONE', author: user('ann') }] },
  closedByPullRequestsReferences: { nodes: [] }, assignments: { nodes: [] }, mentions: { nodes: [] },
  ...overrides,
});
const clientWith = (answers: Record<string, (variables: any) => any>) => {
  const graphql = vi.fn(async (query: string, variables: any) => {
    const name = /query Cabin(\w+)/.exec(query)![1];
    if (!answers[name]) throw new Error(`unexpected ${name}`);
    return answers[name](variables);
  });
  return { client: { graphql } as any, graphql };
};
const owned = (...names: string[]) => () => ({
  viewer: { login: 'me', repositories: page(names.map((name) => ({ name, owner: { login: 'me' }, issues: { totalCount: 1 } }))) },
});
const fail = (message: string) => () => {
  throw new Error(message);
};

describe('fetchIssues', () => {
  it('describes an issue completely', async () => {
    const closing = { nodes: [{ ...pull('ann'), state: 'OPEN', author: user('ann'), updatedAt: ago(1), repository: { nameWithOwner: 'me/app' } }] };
    const { client } = clientWith({
      OwnedRepositories: owned('app'),
      OpenIssues: () => ({ repository: { issues: page([issueNode(1, { closedByPullRequestsReferences: closing })]) } }),
    });
    const { items, warnings } = await fetchIssues(client, policy, null, NOW);
    expect(warnings).toEqual([]);
    expect(items[0]).toMatchObject({
      number: 1, priority: 'high', commentCount: 40, stage: 'in_review', author: { login: 'me', avatarUrl: 'https://a/me' },
      labels: [{ name: 'priority: high', color: 'ff0000' }], milestone: { number: 3, title: 'v1', dueOn: null },
      linkedPullRequests: [{ number: 9, title: 'Fix', url: 'https://x', isDraft: false }], requests: [{ login: 'ann' }],
    });
    expect(items[0]).not.toHaveProperty('comments');
  });

  it('shares one read with the contributor data', async () => {
    const { client, graphql } = clientWith({
      OwnedRepositories: owned('app'),
      OpenIssues: () => ({ repository: { issues: page([issueNode(1)]) } }),
      ContributorPulls: () => ({ search: { issueCount: 0, ...page([]) } }),
    });
    const open = await readOpenIssues(client);
    const issues = await fetchIssues(client, policy, null, NOW, open);
    const people = await fetchContributorData(client, { items: [], fetchedAt: null, warnings: [] }, policy, null, NOW, open);
    expect(issues.items[0].requests).toEqual(people.claims[0].requests);
    expect(graphql.mock.calls.filter(([query]) => query.includes('CabinOpenIssues'))).toHaveLength(1);
  });

  it('keeps earlier issues of a repository that fails, but not of another account', async () => {
    let broken = false;
    const { client } = clientWith({
      OwnedRepositories: owned('app', 'other'),
      OpenIssues: ({ repo }) => (broken && repo === 'other' ? fail('timeout')() : { repository: { issues: page([issueNode(1)]) } }),
    });
    const previous = await fetchIssues(client, policy, null, NOW);
    broken = true;
    const next = await fetchIssues(client, policy, previous, NOW);
    expect(next.items.map((item) => item.repo)).toEqual(['app', 'other']);
    expect(next.warnings).toEqual([{ repository: 'me/other', message: expect.stringContaining('timeout') }]);
    const foreign: IssueSnapshot = { ...previous, items: previous.items.map((item) => ({ ...item, owner: 'you' })) };
    expect((await fetchIssues(client, policy, foreign, NOW)).items).toHaveLength(1);
  });

  it('throws when nothing could be read', async () => {
    const { client } = clientWith({ OwnedRepositories: owned('app'), OpenIssues: fail('rate limit') });
    await expect(fetchIssues(client, policy, null, NOW)).rejects.toThrow('rate limit');
  });
});

it('reads one issue with its comments', async () => {
  const { client } = clientWith({
    IssueDetail: ({ number }) => ({
      viewer: { login: 'me' },
      repository: { issue: number === 1 ? issueNode(1, { state: 'CLOSED', body: 'Text' }) : null },
    }),
  });
  const ref = { owner: 'me', repo: 'app', number: 1 };
  expect(await fetchIssueDetail(client, ref, policy, NOW)).toMatchObject({
    state: 'closed', body: 'Text', commentsTruncated: true, item: { number: 1, reason: 'This issue is closed.' },
    comments: [{ id: 5, isMaintainer: false, author: { login: 'ann' } }],
  });
  await expect(fetchIssueDetail(client, { ...ref, number: 2 }, policy, NOW)).rejects.toThrow('was not found');
});

it('reads every page of the options', async () => {
  const { client } = clientWith({
    IssueLabels: ({ cursor }) => ({ repository: { options: cursor ? page([{ name: 'b', color: '1' }]) : page([{ name: 'a', color: '0' }], 'x') } }),
    IssueMilestones: () => ({ repository: { options: page([{ number: 1, title: 'v1', dueOn: null }]) } }),
    IssueAssignable: () => ({ repository: { options: page([user('me')]) } }),
  });
  expect(await fetchIssueOptions(client, { owner: 'me', repo: 'app' })).toEqual({
    labels: [{ name: 'a', color: '0' }, { name: 'b', color: '1' }],
    milestones: [{ number: 1, title: 'v1', dueOn: null }],
    assignable: [{ login: 'me', avatarUrl: 'https://a/me' }],
  });
});

it('reads issue templates and skips the chooser configuration', async () => {
  const entries = [{ name: 'config.yml', object: { text: 'x' } }, { name: 'bug.yml', object: { text: 'form' } }, { name: 'a.png', object: {} }];
  const { client } = clientWith({ IssueTemplates: () => ({ repository: { folder: { entries }, hidden: null, root: null } }) });
  expect(await fetchIssueTemplates(client, { owner: 'me', repo: 'app' })).toEqual([{ name: 'bug.yml', text: 'form' }]);
});
