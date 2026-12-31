import { expect, it, vi } from 'vitest';
import { assignClaim, unassignClaim } from '../src/claim-actions';

const policy = { maxActiveClaims: 2, claimInactiveDays: 7 };
const input = { owner: 'me', repo: 'app', number: 7, login: 'ann', overrideLimit: false };
const users = (...logins: string[]) => logins.map((login) => ({ login }));

function clientWith(issue: Record<string, unknown> = {}, counts = [0], after = ['ann']) {
  const addAssignees = vi.fn(async () => ({ data: { assignees: users(...after) } }));
  const removeAssignees = vi.fn(async () => ({ data: { assignees: users(...after) } }));
  const graphql = vi.fn(async (_query: string, { cursor }: any) => {
    const page = Number(cursor ?? 0);
    const hasNextPage = page + 1 < counts.length;
    return {
      repositoryOwner: {
        repositories: {
          pageInfo: { hasNextPage, endCursor: String(page + 1) },
          nodes: [{ issues: { totalCount: counts[page] } }],
        },
      },
    };
  });
  const get = vi.fn(async () => ({ data: { state: 'open', assignees: [], ...issue } }));
  return { client: { graphql, rest: { issues: { get, addAssignees, removeAssignees } } } as any, addAssignees, removeAssignees, graphql, get };
}

it('assigns and confirms', async () => {
  const { client, addAssignees } = clientWith({}, [1]);
  expect(await assignClaim(client, input, policy)).toEqual({
    ref: { owner: 'me', repo: 'app', number: 7 },
    ok: true,
    message: 'Assigned @ann.',
  });
  expect(addAssignees).toHaveBeenCalledWith({ owner: 'me', repo: 'app', issue_number: 7, assignees: ['ann'] });
});

it.each([
  ['closed issues', { state: 'closed' }, 'already closed'],
  ['issues of somebody else', { assignees: users('bob') }, 'already assigned to @bob'],
  ['pull requests', { pull_request: {} }, 'is a pull request'],
])('refuses %s', async (_name, issue, message) => {
  const { client, addAssignees } = clientWith(issue);
  const result = await assignClaim(client, { ...input, overrideLimit: true }, policy);
  expect(result.ok).toBe(false);
  expect(result.message).toContain(message);
  expect(addAssignees).not.toHaveBeenCalled();
});

it('refuses people at the limit, across pages, unless it is overridden', async () => {
  const { client, addAssignees, graphql } = clientWith({}, [1, 1]);
  const refused = await assignClaim(client, input, policy);
  expect(refused).toMatchObject({ ok: false, message: '@ann already has 2 assigned issues. The limit is 2.' });
  expect(addAssignees).not.toHaveBeenCalled();
  graphql.mockClear();
  expect((await assignClaim(client, { ...input, overrideLimit: true }, policy)).ok).toBe(true);
  expect(graphql).not.toHaveBeenCalled();
});

it('notices when GitHub ignored the person', async () => {
  const { client } = clientWith({}, [0], []);
  const result = await assignClaim(client, input, policy);
  expect(result.ok).toBe(false);
  expect(result.message).toContain('GitHub did not assign @ann');
});

it('returns API errors as a refusal, without secrets', async () => {
  const { client, get } = clientWith();
  get.mockRejectedValue(new Error('403 for ghp_abc123'));
  expect(await assignClaim(client, input, policy)).toMatchObject({ ok: false, message: '403 for [REDACTED]' });
});

it('unassigns only somebody who is assigned, and confirms', async () => {
  const ref = { owner: 'me', repo: 'app', number: 7 };
  const assigned = clientWith({ assignees: users('Ann', 'bob') }, [], ['bob']);
  expect(await unassignClaim(assigned.client, ref, 'ann')).toMatchObject({ ok: true, message: 'Unassigned @ann.' });
  const free = clientWith();
  expect((await unassignClaim(free.client, ref, 'ann')).ok).toBe(true);
  expect(free.removeAssignees).not.toHaveBeenCalled();
  const stuck = clientWith({ assignees: users('ann') });
  expect((await unassignClaim(stuck.client, ref, 'ann')).ok).toBe(false);
});
