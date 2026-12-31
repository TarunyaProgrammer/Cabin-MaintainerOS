import { describe, expect, it, vi } from 'vitest';
import type { IssueChange, NewIssue } from '@cabin/shared';
import { waitsForRateLimit } from '../src/index';
import { applyIssueChange, applyIssueChanges, createIssue } from '../src/issue-actions';

const policy = { maxActiveClaims: 2, claimInactiveDays: 7 };
const ref = { owner: 'me', repo: 'app', number: 7 };
const refs = (...numbers: number[]) => numbers.map((number) => ({ ...ref, number }));
const UPDATED = '2026-06-01T00:00:00Z';
const noSleep = async () => {};
const httpError = (status: number, message: string, headers = {}) => Object.assign(new Error(message), { status, response: { headers } });

function fake(issue: Record<string, any> = {}, assignedCount = 0) {
  const state = {
    state: 'open', title: 'Old', body: 'Text', updated_at: UPDATED, labels: [{ name: 'bug' }, { name: 'docs' }],
    assignees: [] as { login: string }[], milestone: null as any, ...issue,
  };
  const issues = {
    get: vi.fn(async (_: any) => ({ data: state as any })),
    createComment: vi.fn(async (_: any) => ({ data: {} })),
    addLabels: vi.fn(async ({ labels }: any) => ({ data: [...state.labels, ...labels.map((name: string) => ({ name }))] })),
    removeLabel: vi.fn(async (_: any) => ({ data: [] })),
    addAssignees: vi.fn(async ({ assignees }: any) => ({ data: { assignees: assignees.map((login: string) => ({ login })) } })),
    removeAssignees: vi.fn(async (_: any) => ({ data: { assignees: [] } })),
    update: vi.fn(async ({ milestone }: any) => ({ data: { milestone: milestone ? { number: milestone, title: 'v1' } : null } })),
    create: vi.fn(async (_: any) => ({ data: { number: 8, html_url: 'https://x/8' } })),
  };
  const graphql = vi.fn(async (query: string, _variables?: any): Promise<any> => {
    const pageInfo = { hasNextPage: false };
    if (query.includes('CabinIssueLabels')) {
      const nodes = ['bug', 'docs', 'Area: UI'].map((name) => ({ name, color: '0' }));
      return { repository: { options: { pageInfo, nodes } } };
    }
    return { repositoryOwner: { repositories: { pageInfo, nodes: [{ issues: { totalCount: assignedCount } }] } } };
  });
  const { get, ...writes } = issues;
  const written = () => Object.values(writes).reduce((sum, call) => sum + call.mock.calls.length, 0);
  return { client: { graphql, rest: { issues } } as any, issues, graphql, written };
}

const assign: IssueChange = { type: 'assign', login: 'ann', overrideLimit: false };
const edit: IssueChange = { type: 'edit', title: 'New', body: 'Text', expectedUpdatedAt: UPDATED };

describe('applyIssueChange', () => {
  it.each<[string, IssueChange, Record<string, any>, string, Record<string, any>]>([
    ['comment', { type: 'comment', body: 'Hi' }, {}, 'createComment', { body: 'Hi' }],
    ['comment on a closed issue', { type: 'comment', body: 'Hi' }, { state: 'closed' }, 'createComment', { body: 'Hi' }],
    ['only the missing labels, spelled as they exist', { type: 'add_labels', labels: ['bug', 'area: ui'] }, {}, 'addLabels', { labels: ['Area: UI'] }],
    ['remove a label', { type: 'remove_labels', labels: ['BUG', 'gone'] }, {}, 'removeLabel', { name: 'bug' }],
    ['assign', assign, {}, 'addAssignees', { assignees: ['ann'] }],
    ['unassign', { type: 'unassign', login: 'ann' }, { assignees: [{ login: 'Ann' }] }, 'removeAssignees', { assignees: ['ann'] }],
    ['milestone', { type: 'set_milestone', milestone: 3 }, {}, 'update', { milestone: 3 }],
    ['no milestone', { type: 'set_milestone', milestone: null }, { milestone: { number: 3 } }, 'update', { milestone: null }],
    ['close', { type: 'close', reason: 'not_planned' }, {}, 'update', { state: 'closed', state_reason: 'not_planned' }],
    ['reopen', { type: 'reopen' }, { state: 'closed' }, 'update', { state: 'open', state_reason: 'reopened' }],
    ['edit', edit, {}, 'update', { title: 'New', body: 'Text' }],
  ])('sends: %s', async (_name, change, issue, method, expected) => {
    const { client, issues, written } = fake(issue);
    expect(await applyIssueChange(client, ref, change, policy)).toMatchObject({ ref, ok: true });
    expect(written()).toBe(1);
    const [params] = (issues as any)[method].mock.calls[0];
    expect(params).toMatchObject({ owner: 'me', repo: 'app', issue_number: 7, ...expected, request: { retries: 0, failFast: true } });
  });

  it.each<[IssueChange, Record<string, any>]>([
    [{ type: 'add_labels', labels: ['Bug'] }, {}],
    [{ type: 'remove_labels', labels: ['Area: UI'] }, {}],
    [{ type: 'set_milestone', milestone: null }, {}],
    [{ type: 'set_milestone', milestone: 3 }, { milestone: { number: 3 } }],
    [{ type: 'close', reason: 'completed' }, { state: 'closed' }],
    [{ type: 'reopen' }, {}],
    [{ type: 'edit', title: 'Old', body: 'Text', expectedUpdatedAt: UPDATED }, {}],
  ])('has nothing to change for %o', async (change, issue) => {
    const { client, written } = fake(issue);
    const result = await applyIssueChange(client, ref, change, policy);
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining('nothing to change') });
    expect(written()).toBe(0);
  });

  it.each<[string, IssueChange, Record<string, any>, string]>([
    ['pull requests', { type: 'comment', body: 'Hi' }, { pull_request: {} }, 'is a pull request'],
    ['closed issues', { type: 'add_labels', labels: ['bug'] }, { state: 'closed' }, 'is closed'],
    ['unassigning on a closed issue', { type: 'unassign', login: 'ann' }, { state: 'closed' }, 'is closed'],
    ['unknown labels', { type: 'add_labels', labels: ['bug', 'nope'] }, {}, 'has no label "nope"'],
    ['an edit of something that changed', edit, { updated_at: '2026-06-02T00:00:00Z' }, 'changed since'],
    ['a taken issue', assign, { assignees: [{ login: 'bob' }] }, 'already assigned to @bob'],
  ])('refuses %s', async (_name, change, issue, message) => {
    const { client, written } = fake(issue);
    expect(await applyIssueChange(client, ref, change, policy)).toMatchObject({ ok: false, message: expect.stringContaining(message) });
    expect(written()).toBe(0);
  });

  it('respects the claim limit unless it is overridden, and notices an ignored login', async () => {
    const { client, issues, written } = fake({}, 2);
    expect((await applyIssueChange(client, ref, assign, policy)).message).toContain('The limit is 2');
    expect(written()).toBe(0);
    expect((await applyIssueChange(client, ref, { ...assign, overrideLimit: true }, policy)).ok).toBe(true);
    issues.addAssignees.mockResolvedValue({ data: { assignees: [] } });
    expect((await applyIssueChange(client, ref, { ...assign, overrideLimit: true }, policy)).message).toContain('did not assign');
  });

  it('says whether something may have been sent', async () => {
    const { client, issues } = fake();
    const send = () => applyIssueChange(client, ref, { type: 'comment', body: 'Hi' }, policy);
    issues.createComment.mockRejectedValueOnce(httpError(502, 'Bad gateway'));
    expect((await send()).message).toContain('Check GitHub before you try again');
    expect(issues.createComment).toHaveBeenCalledTimes(1);
    issues.createComment.mockRejectedValueOnce(httpError(403, 'locked'));
    expect((await send()).message).toBe('GitHub refused this: locked');
    issues.get.mockRejectedValueOnce(new Error('offline ghp_secret1'));
    expect((await send()).message).toBe('Nothing was changed: offline [REDACTED]');
  });
});

describe('applyIssueChanges', () => {
  const close: IssueChange = { type: 'close', reason: 'completed' };

  it('pauses between issues, skips duplicates and goes on after a failure', async () => {
    const { client, issues } = fake();
    issues.update.mockRejectedValueOnce(httpError(500, 'oops'));
    const sleep = vi.fn(noSleep);
    const results = await applyIssueChanges(client, [...refs(1, 2, 3), ...refs(2)], close, policy, sleep);
    expect(results.map((r) => [r.ref.number, r.ok])).toEqual([[1, false], [2, true], [3, true]]);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it.each([
    httpError(429, 'slow down'),
    httpError(403, 'You have exceeded a secondary rate limit'),
    httpError(403, 'Forbidden', { 'x-ratelimit-remaining': '0' }),
  ])('stops at a rate limit: %s', async (error) => {
    const { client, issues } = fake();
    issues.update.mockResolvedValueOnce({ data: { milestone: null } }).mockRejectedValueOnce(error);
    const results = await applyIssueChanges(client, refs(1, 2, 3, 4), close, policy, noSleep);
    expect(results.map((r) => r.ok)).toEqual([true, false, false, false]);
    expect(results[3].message).toContain('Not done');
    expect(issues.get).toHaveBeenCalledTimes(2);
  });

  it('counts its own assignments towards the limit', async () => {
    const { client, issues } = fake({}, 0); // GitHub keeps reporting the old count
    const results = await applyIssueChanges(client, refs(1, 2, 3), assign, policy, noSleep);
    expect(results.map((r) => r.ok)).toEqual([true, true, false]);
    expect(results[2].message).toContain('already has 2 assigned issues');
    expect(issues.addAssignees).toHaveBeenCalledTimes(2);
  });

  it('reads the labels of a repository once', async () => {
    const { client, graphql } = fake();
    await applyIssueChanges(client, refs(1, 2, 3), { type: 'add_labels', labels: ['Area: UI'] }, policy, noSleep);
    expect(graphql).toHaveBeenCalledTimes(1);
  });

  it.each<[string, typeof ref[], IssueChange]>([
    ['a single-issue change', refs(1, 2), edit],
    ['too many issues', refs(...Array.from({ length: 51 }, (_, i) => i + 1)), close],
    ['a milestone across repositories', [ref, { ...ref, repo: 'other' }], { type: 'set_milestone', milestone: 1 }],
  ])('refuses %s as a whole', async (_name, targets, change) => {
    const { client, issues } = fake();
    const results = await applyIssueChanges(client, targets, change, policy, noSleep);
    expect(results).toHaveLength(targets.length);
    expect(results.every((r) => !r.ok && r.message.startsWith('Nothing was changed'))).toBe(true);
    expect(issues.get).not.toHaveBeenCalled();
  });
});

describe('createIssue', () => {
  const input: NewIssue = { owner: 'me', repo: 'app', title: 'T', body: 'B', labels: ['BUG'], milestone: null };

  it('creates it once with existing labels', async () => {
    const { client, issues } = fake();
    expect(await createIssue(client, input)).toEqual({
      result: { ok: true, message: 'Created #8.' }, ref: { ...ref, number: 8 }, url: 'https://x/8',
    });
    const [params] = issues.create.mock.calls[0];
    expect(params).toEqual({ owner: 'me', repo: 'app', title: 'T', body: 'B', labels: ['bug'], request: { retries: 0, failFast: true } });
  });

  it('refuses unknown labels and never repeats a failed request', async () => {
    const { client, issues } = fake();
    expect(await createIssue(client, { ...input, labels: ['nope'] })).toMatchObject({ result: { ok: false }, ref: null, url: null });
    expect(issues.create).not.toHaveBeenCalled();
    issues.create.mockRejectedValue(httpError(502, 'Bad gateway'));
    expect((await createIssue(client, input)).result.message).toContain('Check GitHub before you try again');
    expect(issues.create).toHaveBeenCalledTimes(1);
  });
});

it('lets only ordinary requests wait for a rate limit, once', () => {
  expect(waitsForRateLimit({ retryCount: 0 })).toBe(true);
  expect(waitsForRateLimit({ retryCount: 1 })).toBe(false);
  expect(waitsForRateLimit({ retryCount: 0, failFast: true })).toBe(false);
});
