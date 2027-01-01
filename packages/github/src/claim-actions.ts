import type { Octokit } from 'octokit';
import type { ActionResult, AssignClaim, ContributorPolicy, ItemRef } from '@cabin/shared';
import { isRateLimit, redactSecrets } from './common';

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

export async function countAssignedIssues(
  client: Octokit,
  owner: string,
  login: string,
  request?: Record<string, unknown>
): Promise<number> {
  let count = 0;
  let cursor: string | null = null;
  do {
    const data: any = await client.graphql(ASSIGNED_COUNT_QUERY, { owner, login, cursor, ...(request && { request }) });
    const connection = data.repositoryOwner?.repositories;
    if (!connection) throw new Error(`GitHub did not list the repositories of ${owner}.`);
    for (const node of connection.nodes) count += node?.issues?.totalCount ?? 0;
    cursor = connection.pageInfo.hasNextPage ? connection.pageInfo.endCursor : null;
  } while (cursor);
  return count;
}

async function toResult(ref: ItemRef, run: () => Promise<Outcome>): Promise<ActionResult> {
  const { owner, repo, number } = ref;
  try {
    return { ref: { owner, repo, number }, ...(await run()) };
  } catch (err: any) {
    return { ref: { owner, repo, number }, ok: false, message: redactSecrets(String(err?.message || 'GitHub refused.')) };
  }
}

export type Outcome = Omit<ActionResult, 'ref'>;

export interface IssueState {
  state: string;
  pull_request?: unknown;
  assignees?: { login?: string }[] | null;
}

export interface AssignOptions {
  /** How many open issues the person already has. */
  countAssigned?: (owner: string, login: string) => Promise<number>;
  /** Extra Octokit request options. */
  request?: Record<string, unknown>;
  /** Runs right before the write. When it throws, nothing is sent. */
  beforeWrite?: () => Promise<void>;
}

/** Assigns an issue that was just read. Throws when a request fails. */
export async function assignTo(
  client: Octokit,
  input: AssignClaim,
  policy: ContributorPolicy,
  issue: IssueState,
  { countAssigned = (owner, login) => countAssignedIssues(client, owner, login), request, beforeWrite }: AssignOptions = {}
): Promise<Outcome> {
  const { owner, repo, number, login, overrideLimit } = input;
  if (issue.pull_request) return { ok: false, message: `#${number} is a pull request, not an issue.` };
  if (issue.state !== 'open') return { ok: false, message: `#${number} is already closed.` };
  if (hasLogin(issue.assignees, login)) return { ok: true, message: `@${login} is already assigned.` };
  if (issue.assignees?.length) {
    const others = issue.assignees.map((user) => `@${user.login}`).join(', ');
    return { ok: false, message: `#${number} is already assigned to ${others}.` };
  }

  if (!overrideLimit) {
    const count = await countAssigned(owner, login);
    if (count >= policy.maxActiveClaims) {
      return {
        ok: false,
        message: `@${login} already has ${count} assigned ${count === 1 ? 'issue' : 'issues'}. The limit is ${policy.maxActiveClaims}.`,
      };
    }
  }

  await beforeWrite?.();
  // GitHub answers with success even when it ignored the login
  const { data: updated } = await client.rest.issues.addAssignees({
    owner,
    repo,
    issue_number: number,
    assignees: [login],
    ...(request && { request }),
  });
  if (!hasLogin(updated.assignees, login)) {
    return {
      ok: false,
      message: `GitHub did not assign @${login}. Only collaborators and people who commented on the issue can be assigned.`,
    };
  }
  return { ok: true, message: `Assigned @${login}.` };
}

export interface AutoAssignOutcome {
  /**
   * `not_assignable`: GitHub does not accept this person here. `limit`: they have enough issues.
   * `changed`: the issue is no longer free. `stopped`: `mayWrite` said no.
   * `not_sent`: GitHub could not be asked, and nothing was changed.
   * `refused` and `unclear`: the write failed. After `unclear` it may still have arrived.
   */
  kind: 'assigned' | 'not_assignable' | 'limit' | 'changed' | 'stopped' | 'not_sent' | 'refused' | 'unclear';
  message: string;
}

export interface AutoAssignChecks {
  /** Issues the person has at least. GitHub's own count can lag behind assignments made a moment ago. */
  countAtLeast: number;
  /** Asked right before the write. */
  mayWrite: () => Promise<boolean>;
}

/** GitHub accepts an assignee only with access to the repository or a comment on the issue. */
export async function isAssignable(client: Octokit, { owner, repo, number }: ItemRef, login: string): Promise<boolean> {
  try {
    await client.request('GET /repos/{owner}/{repo}/issues/{issue_number}/assignees/{assignee}', {
      owner,
      repo,
      issue_number: number,
      assignee: login,
    });
    return true;
  } catch (err: any) {
    if (err?.status === 404) return false;
    throw err;
  }
}

/** Assigns without a person watching, so it tells apart whether anything may have been sent. Sends at most once. */
export async function assignAutomatically(
  client: Octokit,
  input: AssignClaim,
  policy: ContributorPolicy,
  { countAtLeast, mayWrite }: AutoAssignChecks
): Promise<AutoAssignOutcome> {
  let count = 0;
  let stopped = false;
  let sent = false;
  try {
    const issue = await readIssue(client, input);
    if (issue.state === 'open' && !issue.assignees?.length && !(await isAssignable(client, input, input.login))) {
      return { kind: 'not_assignable', message: `GitHub cannot assign @${input.login} yet.` };
    }
    const { ok, message } = await assignTo(client, { ...input, overrideLimit: false }, policy, issue, {
      countAssigned: async (owner, login) => (count = Math.max(countAtLeast, await countAssignedIssues(client, owner, login))),
      request: { retries: 0, failFast: true },
      beforeWrite: async () => {
        stopped = !(await mayWrite());
        if (stopped) throw new Error('Automatic assignment was switched off.');
        sent = true;
      },
    });
    if (sent) return { kind: ok ? 'assigned' : 'not_assignable', message };
    return { kind: count >= policy.maxActiveClaims ? 'limit' : 'changed', message };
  } catch (err: any) {
    const message = redactSecrets(String(err?.message || 'GitHub did not answer.'));
    if (stopped) return { kind: 'stopped', message };
    // A rate limit is checked before GitHub does anything
    if (!sent || isRateLimit(err)) return { kind: 'not_sent', message };
    return { kind: err?.status >= 400 && err.status < 500 ? 'refused' : 'unclear', message };
  }
}

/** Unassigns an issue that was just read. Throws when a request fails. */
export async function unassignFrom(
  client: Octokit,
  { owner, repo, number }: ItemRef,
  login: string,
  issue: IssueState,
  request?: Record<string, unknown>
): Promise<Outcome> {
  if (!hasLogin(issue.assignees, login)) return { ok: true, message: `@${login} was no longer assigned.` };
  const { data: updated } = await client.rest.issues.removeAssignees({
    owner,
    repo,
    issue_number: number,
    assignees: [login],
    ...(request && { request }),
  });
  if (hasLogin(updated.assignees, login)) return { ok: false, message: `GitHub did not unassign @${login}.` };
  return { ok: true, message: `Unassigned @${login}.` };
}

/** Reads the issue again first, because the list the maintainer saw can be minutes old. */
export function assignClaim(client: Octokit, input: AssignClaim, policy: ContributorPolicy): Promise<ActionResult> {
  return toResult(input, async () => assignTo(client, input, policy, await readIssue(client, input)));
}

export function unassignClaim(client: Octokit, ref: ItemRef, login: string): Promise<ActionResult> {
  return toResult(ref, async () => unassignFrom(client, ref, login, await readIssue(client, ref)));
}

async function readIssue(client: Octokit, { owner, repo, number }: ItemRef): Promise<IssueState> {
  return (await client.rest.issues.get({ owner, repo, issue_number: number })).data;
}
