import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assignAutomatically, unassignClaim } from '@cabin/github';
import { decideAutoAssign, personKey } from '../src/auto-assign/decide';
import { AutoAssignService, MAX_ASSIGNMENTS_PER_RUN } from '../src/auto-assign/auto-assign-service';

const NOW = new Date('2026-06-30T12:00:00Z');
const policy = { maxActiveClaims: 2, claimInactiveDays: 7 };
const rules = { autoAssign: ['me/app'], notify: null };
const day = (ago: number) => new Date(NOW.getTime() - ago * 86_400_000).toISOString();

const asks = (login: string, ago = 1, extra = {}) => ({
  login, isBot: false, association: 'NONE', body: 'Can I work on this issue?', url: 'https://x', createdAt: day(ago), ...extra,
});
const pull = (number: number, login: string, extra = {}) => ({
  number, login, isOpen: true, title: 'Fix', url: 'https://x', isDraft: false, closesIssue: true, createdAt: day(3), at: day(1), ...extra,
});
const issue = (number: number, extra: any = {}): any => ({
  owner: 'me', repo: 'app', number, title: `Issue ${number}`, url: `https://x/${number}`, labels: [], createdAt: day(60),
  updatedAt: day(1), assignees: [], comments: [], assignments: [], pulls: [], commentCount: extra.comments?.length ?? 0, ...extra,
});
const openOf = (issues: any[], extra = {}): any => ({
  maintainer: 'me', listed: new Set(['me/app']), listComplete: true, listError: null,
  repositories: [{ owner: 'me', repo: 'app', complete: true, error: null, issues, ...extra }],
});

describe('decideAutoAssign', () => {
  const decide = (issues: any[], input: any = {}) =>
    decideAutoAssign({ open: openOf(issues, input.repository), rules, policy, now: NOW, ...input }).map((d) =>
      d.action === 'assign' ? `${d.ref.number}:${d.login}` : `${d.ref.number}:${d.reason}`
    );

  it.each<[string, any, string[]]>([
    ['the first asker', { comments: [asks('ann', 2), asks('bob', 1)] }, ['1:ann']],
    ['an asker with an own pull request', { comments: [asks('ann')], pulls: [pull(5, 'Ann')] }, ['1:ann']],
    ['an asker while somebody else has a pull request', { comments: [asks('ann')], pulls: [pull(5, 'bob')] }, ['1:other_pull']],
    ['the one author', { pulls: [pull(5, 'bob'), pull(6, 'bob')] }, ['1:bob']],
    ['several authors', { pulls: [pull(5, 'bob'), pull(6, 'ann')] }, ['1:several_authors']],
    ['a closed or only mentioning pull request', { pulls: [pull(5, 'bob', { isOpen: false }), pull(6, 'bob', { closesIssue: false })] }, []],
    ['the owner', { comments: [asks('me')], pulls: [pull(5, 'me')] }, []],
    ['bots and deleted accounts', { comments: [asks('helper', 1, { isBot: true }), asks('ghost')], pulls: [pull(5, 'dependabot', { isBot: true })] }, []],
    ['a deleted author', { pulls: [pull(5, 'unknown')] }, []],
    ['an old request', { comments: [asks('ann', 31)] }, ['1:old_request']],
    ['a request from before they were unassigned', { comments: [asks('ann', 5)], assignments: [{ login: 'ann', type: 'unassigned', at: day(2) }] }, []],
    ['a new request after that', { comments: [asks('ann', 1)], assignments: [{ login: 'ann', type: 'unassigned', at: day(2) }] }, ['1:ann']],
    ['an author who was unassigned, although the pull request moved since', { pulls: [pull(5, 'bob')], assignments: [{ login: 'bob', type: 'unassigned', at: day(2) }] }, []],
    ['comments that were not read', { comments: [asks('ann')], commentCount: 31 }, ['1:unread_comments']],
    ['an assigned issue', { comments: [asks('ann')], assignees: ['bob'] }, []],
    ['no interest', {}, []],
  ])('%s', (_name, facts, expected) => expect(decide([issue(1, facts)])).toEqual(expected));

  it('counts assigned issues and the ones of this run', () => {
    const issues = [1, 2, 3].map((n) => issue(n, { comments: [asks('ann', 9 - n)] }));
    expect(decide(issues)).toEqual(['1:ann', '2:ann', '3:limit']);
    expect(decide([...issues, issue(4, { assignees: ['Ann'] })])).toEqual(['1:ann', '2:limit', '3:limit']);
  });

  it('decides nothing without permission, complete data or after an undo', () => {
    const issues = [issue(1, { comments: [asks('ann')] })];
    expect(decide(issues, { rules: { autoAssign: ['me/other'] } })).toEqual([]);
    expect(decide(issues, { repository: { complete: false } })).toEqual([]);
    expect(decide(issues, { blocked: new Set([personKey(issue(1), 'Ann')]) })).toEqual([]);
  });
});

describe('AutoAssignService', () => {
  let documents: Map<string, any>;
  let issues: any[];
  let current: typeof rules;
  let cannotAssign: string[];
  let add: any;
  let refresh: any;
  let now: Date;
  let complete: boolean;
  let service: AutoAssignService;

  const find = (number: number) => issues.find((i) => i.number === number);
  const users = (number: number) => ({ data: { state: 'open', assignees: find(number).assignees.map((login: string) => ({ login })) } });
  const client: any = {
    graphql: async (_q: string, { login }: any) => ({
      repositoryOwner: {
        repositories: {
          pageInfo: { hasNextPage: false },
          nodes: [{ issues: { totalCount: issues.filter((i) => i.assignees.includes(login)).length } }],
        },
      },
    }),
    request: async (_route: string, { assignee }: any) => {
      if (cannotAssign.includes(assignee)) throw Object.assign(new Error('Not Found'), { status: 404 });
    },
    rest: {
      issues: {
        get: async ({ issue_number }: any) => users(issue_number),
        addAssignees: (input: any) => add(input),
        removeAssignees: async ({ issue_number }: any) => {
          find(issue_number).assignees = [];
          return users(issue_number);
        },
      },
    },
  };
  const create = () =>
    new AutoAssignService({
      db: {
        getDocument: async (key: string) => structuredClone(documents.get(key) ?? null),
        saveDocument: async (key: string, value: unknown) => void documents.set(key, structuredClone(value)),
      } as any,
      openIssues: { read: async () => structuredClone(openOf(issues, { complete })) },
      contributors: {
        assignAutomatically: (input, checks) => assignAutomatically(client, input, policy, checks),
        unassign: (ref, login) => unassignClaim(client, ref, login),
        getPolicy: async () => policy,
        refreshAfterAssigning: refresh,
      },
      getClient: async () => client,
      getRules: async () => current,
      onUpdated: () => {},
      now: () => now,
    });
  const statuses = async () =>
    Object.fromEntries((await service.list()).map((e) => [e.ref.number, e.status]));

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    documents = new Map();
    issues = [];
    current = rules;
    cannotAssign = [];
    now = NOW;
    complete = true;
    add = vi.fn(async ({ issue_number, assignees }: any) => {
      find(issue_number).assignees = [...assignees];
      return users(issue_number);
    });
    refresh = vi.fn();
    service = create();
  });

  it('gives one person no more than the limit in one run, and sends each request once', async () => {
    issues = [1, 2, 3, 4, 5].map((n) => issue(n, { comments: [asks('ann', 9 - n)] }));
    await service.run();
    expect(await statuses()).toEqual({ 1: 'assigned', 2: 'assigned', 3: 'needs_you', 4: 'needs_you', 5: 'needs_you' });
    expect(add).toHaveBeenCalledTimes(2);
    expect(add.mock.calls[0][0].request).toEqual({ retries: 0, failFast: true });
    expect((await service.list()).find((e) => e.ref.number === 3)).toMatchObject({ login: 'ann', canAssign: 'over_limit' });
  });

  it('stops when it is switched off in the middle of a run', async () => {
    issues = [issue(1, { comments: [asks('ann', 2)] }), issue(2, { comments: [asks('bob')] })];
    const assign = add.getMockImplementation();
    add.mockImplementation(async (input: any) => {
      current = { ...rules, autoAssign: [] };
      return assign(input);
    });
    await service.run();
    expect(add).toHaveBeenCalledTimes(1);
    expect(await statuses()).toEqual({ 1: 'assigned' });
  });

  it('asks for permission again right before the write', async () => {
    issues = [issue(1, { comments: [asks('ann')] })];
    const check = vi.spyOn(client, 'request').mockImplementation(async () => {
      current = { ...rules, autoAssign: [] };
    });
    await service.run();
    check.mockRestore();
    expect(add).not.toHaveBeenCalled();
    expect(await service.list()).toEqual([]);
  });

  it('does not repeat an assignment that a restart interrupted', async () => {
    issues = [issue(1, { comments: [asks('ann')] })];
    add.mockReturnValue(new Promise(() => {}));
    void service.run();
    await vi.waitFor(() => expect(add).toHaveBeenCalled());
    expect(await service.list()).toEqual([]);

    service = create();
    await service.run();
    expect(add).toHaveBeenCalledTimes(1);
    expect(await statuses()).toEqual({ 1: 'failed' });

    find(1).assignees = ['ann'];
    await service.run();
    expect(await statuses()).toEqual({ 1: 'assigned' });
  });

  it('keeps an unclear answer as failed, and tries again after a rate limit', async () => {
    issues = [issue(1, { comments: [asks('ann')] })];
    add.mockRejectedValueOnce(Object.assign(new Error('Slow down'), { status: 429 }));
    await service.run(true);
    expect(await service.list()).toEqual([]);
    add.mockRejectedValueOnce(new Error('socket hang up'));
    await service.run(true);
    await service.run(true);
    expect(await statuses()).toEqual({ 1: 'failed' });
    expect(add).toHaveBeenCalledTimes(2);
  });

  it('asks for a comment when GitHub would ignore the person, and assigns once it accepts them', async () => {
    issues = [issue(1, { pulls: [pull(5, 'bob')] })];
    cannotAssign = ['bob'];
    await service.run();
    const [entry] = await service.list();
    expect(entry).toMatchObject({ status: 'needs_you', login: 'bob', pullNumber: 5, message: expect.stringContaining('Ask @bob to comment') });
    expect(entry.canAssign).toBeUndefined();
    now = new Date(NOW.getTime() + 600_000);
    await service.run();
    expect(await service.list()).toEqual([entry]);
    expect(add).not.toHaveBeenCalled();
    cannotAssign = [];
    await service.run();
    expect(await statuses()).toEqual({ 1: 'assigned' });
  });

  it('a refused person does not use up their limit', async () => {
    issues = [issue(1, { pulls: [pull(5, 'ann')] }), issue(2, { comments: [asks('ann', 2)] }), issue(3, { comments: [asks('ann', 1)] })];
    add.mockResolvedValueOnce({ data: { assignees: [] } });
    await service.run();
    expect(await statuses()).toEqual({ 1: 'needs_you', 2: 'assigned', 3: 'assigned' });
  });

  it('undoes an assignment for good', async () => {
    issues = [issue(1, { comments: [asks('ann')] })];
    await service.run();
    const [{ id }] = await service.list();
    expect(await service.undo(id)).toMatchObject({ ok: true });
    await service.run(true);
    expect(await statuses()).toEqual({ 1: 'undone' });
    // Even a new request does not count
    find(1).comments = [asks('ann', 0)];
    documents.delete('auto-assign-log');
    await service.run(true);
    expect(add).toHaveBeenCalledTimes(1);
    await expect(service.undo(id)).rejects.toThrow('no longer be undone');
  });

  it('assigns at most ten per run, and its own refresh does not start a chain', async () => {
    issues = Array.from({ length: 25 }, (_, i) => issue(i + 1, { comments: [asks(`user${i}`)] }));
    refresh.mockImplementation(() => void service.run());
    await service.run();
    await service.run();
    expect(add).toHaveBeenCalledTimes(MAX_ASSIGNMENTS_PER_RUN);
    expect(refresh).toHaveBeenCalledTimes(1);
    now = new Date(NOW.getTime() + 600_000);
    await service.run();
    expect(add).toHaveBeenCalledTimes(2 * MAX_ASSIGNMENTS_PER_RUN);
  });

  it('drops waiting entries only when it knows that they no longer apply', async () => {
    issues = [issue(1, { comments: [asks('ann', 40)] })];
    await service.run();
    complete = false;
    issues = [];
    await service.run();
    expect(await statuses()).toEqual({ 1: 'needs_you' });
    complete = true;
    await service.run();
    expect(await service.list()).toEqual([]);
  });

  it('runs at once for a repository that was switched on, not for other changes', async () => {
    issues = [issue(1, { comments: [asks('ann')] })];
    current = { autoAssign: [], notify: null };
    await service.run();
    service.rulesChanged({ autoAssign: [], notify: [] } as any);
    expect(add).not.toHaveBeenCalled();
    current = rules;
    service.rulesChanged(rules);
    await vi.waitFor(async () => expect(await statuses()).toEqual({ 1: 'assigned' }));
  });

  it('previews without changing anything', async () => {
    current = { autoAssign: [], notify: null };
    cannotAssign = ['bob'];
    issues = [issue(1, { comments: [asks('ann')] }), issue(2, { pulls: [pull(5, 'bob')] }), issue(3, { comments: [asks('eve', 50)] })];
    expect(await service.preview(['ME/app'])).toEqual({
      assign: [{ ref: { owner: 'me', repo: 'app', number: 1 }, title: 'Issue 1', url: 'https://x/1', login: 'ann' }],
      needsYou: 2,
      incomplete: [],
    });
    expect(add).not.toHaveBeenCalled();
    expect(documents.size).toBe(0);
  });
});
