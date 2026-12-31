import type { Octokit } from 'octokit';
import type { ActionResult, AssignClaim, ContributorPolicy, ItemRef } from '@cabin/shared';
import { redactSecrets } from './common';

const ASSIGNED_COUNT_QUERY = `
  query CabinAssignedCount($owner: String!, $login: String!, $cursor: String) {
    repositoryOwner(login: $owner) {
      repositories(first: 100, after: $cursor, ownerAffiliations: OWNER, isArchived: false) {
        pageInfo { hasNextPage endCursor }
        nodes { issues(states: OPEN, filterBy: { assignee: $login }) { totalCount } }
      }
    }
  }
`;

const hasLogin = (users: { login?: string }[] | null | undefined, login: string): boolean =>
  (users ?? []).some((user) => user.login?.toLowerCase() === login.toLowerCase());

async function countAssignedIssues(client: Octokit, owner: string, login: string): Promise<number> {
  let count = 0;
  let cursor: string | null = null;
  do {
    const data: any = await client.graphql(ASSIGNED_COUNT_QUERY, { owner, login, cursor });
    const connection = data.repositoryOwner?.repositories;
    if (!connection) throw new Error(`GitHub did not list the repositories of ${owner}.`);
    for (const node of connection.nodes) count += node?.issues?.totalCount ?? 0;
    cursor = connection.pageInfo.hasNextPage ? connection.pageInfo.endCursor : null;
  } while (cursor);
  return count;
}

async function toResult(ref: ItemRef, run: () => Promise<Omit<ActionResult, 'ref'>>): Promise<ActionResult> {
  const { owner, repo, number } = ref;
  try {
    return { ref: { owner, repo, number }, ...(await run()) };
  } catch (err: any) {
    return { ref: { owner, repo, number }, ok: false, message: redactSecrets(String(err?.message || 'GitHub refused.')) };
  }
}

/** Reads the issue again first, because the list the maintainer saw can be minutes old. */
export function assignClaim(client: Octokit, input: AssignClaim, policy: ContributorPolicy): Promise<ActionResult> {
  const { owner, repo, number, login, overrideLimit } = input;
  return toResult(input, async () => {
    const target = { owner, repo, issue_number: number };
    const { data: issue } = await client.rest.issues.get(target);
    if (issue.pull_request) return { ok: false, message: `#${number} is a pull request, not an issue.` };
    if (issue.state !== 'open') return { ok: false, message: `#${number} is already closed.` };
    if (hasLogin(issue.assignees, login)) return { ok: true, message: `@${login} is already assigned.` };
    if (issue.assignees?.length) {
      const others = issue.assignees.map((user) => `@${user.login}`).join(', ');
      return { ok: false, message: `#${number} is already assigned to ${others}.` };
    }

    if (!overrideLimit) {
      const count = await countAssignedIssues(client, owner, login);
      if (count >= policy.maxActiveClaims) {
        return {
          ok: false,
          message: `@${login} already has ${count} assigned ${count === 1 ? 'issue' : 'issues'}. The limit is ${policy.maxActiveClaims}.`,
        };
      }
    }

    // GitHub answers with success even when it ignored the login
    const { data: updated } = await client.rest.issues.addAssignees({ ...target, assignees: [login] });
    if (!hasLogin(updated.assignees, login)) {
      return {
        ok: false,
        message: `GitHub did not assign @${login}. Only collaborators and people who commented on the issue can be assigned.`,
      };
    }
    return { ok: true, message: `Assigned @${login}.` };
  });
}

export function unassignClaim(client: Octokit, ref: ItemRef, login: string): Promise<ActionResult> {
  return toResult(ref, async () => {
    const target = { owner: ref.owner, repo: ref.repo, issue_number: ref.number };
    const { data: issue } = await client.rest.issues.get(target);
    if (!hasLogin(issue.assignees, login)) return { ok: true, message: `@${login} was no longer assigned.` };
    const { data: updated } = await client.rest.issues.removeAssignees({ ...target, assignees: [login] });
    if (hasLogin(updated.assignees, login)) return { ok: false, message: `GitHub did not unassign @${login}.` };
    return { ok: true, message: `Unassigned @${login}.` };
  });
}
