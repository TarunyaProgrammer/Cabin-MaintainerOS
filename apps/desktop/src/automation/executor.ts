import type { GitHubService } from '@cabin/github';
import { sameName, StoredProposal } from './engine';

export type GitHubClient = GitHubService['client'];

const SNAPSHOT_MARGIN_MS = 2 * 60 * 1000; // A sync takes time, and clocks differ
const MERGEABLE_ATTEMPTS = 3;
const MERGEABLE_DELAY_MS = 1500;

const TARGET_QUERY = `
  query CabinAutomationTarget($owner: String!, $repo: String!, $number: Int!) {
    viewer { login }
    repository(owner: $owner, name: $repo) {
      issueOrPullRequest(number: $number) {
        __typename
        ... on Issue {
          issueState: state
          labels(first: 100) { nodes { name } }
          assignees(first: 20) { nodes { login } }
          comments(last: 100) { nodes { createdAt body author { login } } }
          closedByPullRequestsReferences(first: 5, includeClosedPrs: false) { nodes { number } }
        }
        ... on PullRequest {
          pullState: state
          isDraft
          mergeable
          headRefOid
          reviewDecision
          labels(first: 100) { nodes { name } }
          comments(last: 100) { nodes { createdAt body author { login } } }
          reviews(last: 50) { nodes { submittedAt author { login } } }
          closingIssuesReferences(first: 1) { totalCount }
          commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
        }
      }
    }
  }
`;

/** The proposal no longer fits, or could not be checked. GitHub was not changed. */
class NotSentError extends Error {
  constructor(reason: string) {
    super(`Nothing was sent. ${reason}`);
  }
}

const nodesOf = (connection: any): any[] => (connection?.nodes ?? []).filter(Boolean);

async function readTarget(client: GitHubClient, { target }: StoredProposal): Promise<{ viewer: string; item: any }> {
  let data: any;
  try {
    data = await client.graphql(TARGET_QUERY, { ...target });
  } catch (err: any) {
    throw new NotSentError(`The current state could not be read from GitHub: ${err.message}`);
  }
  const item = data.repository?.issueOrPullRequest;
  if (!item) throw new NotSentError('It was not found on GitHub.');
  return { viewer: data.viewer.login, item };
}

function isAlreadyApplied({ effect, basis }: StoredProposal, item: any, viewer: string): boolean {
  const assignees = nodesOf(item.assignees).map((user) => user.login);
  switch (effect.type) {
    case 'comment':
      return nodesOf(item.comments).some(
        (comment) =>
          sameName(comment.author?.login ?? '', viewer) &&
          comment.createdAt > basis.activityAt &&
          comment.body.trim() === effect.body.trim()
      );
    case 'add_label':
      return nodesOf(item.labels).some((label) => sameName(label.name, effect.label));
    case 'assign':
      return assignees.some((login) => sameName(login, effect.login));
    case 'unassign':
      return !assignees.some((login) => effect.logins.some((other) => sameName(login, other)));
  }
}

function findReply({ basis }: StoredProposal, item: any): string | null {
  const since = Math.max(Date.parse(basis.activityAt), Date.parse(basis.observedAt) - SNAPSHOT_MARGIN_MS);
  const events = [
    ...nodesOf(item.comments).map((c) => ({ login: c.author?.login, at: c.createdAt })),
    ...nodesOf(item.reviews).map((r) => ({ login: r.author?.login, at: r.submittedAt })),
  ];
  const reply = events.find(
    ({ login, at }) => login && at && Date.parse(at) > since && basis.logins.some((other) => sameName(login, other))
  );
  return reply ? `@${reply.login} has replied since this was proposed. Read that first.` : null;
}

function findIssueChange(proposal: StoredProposal, item: any): string | null {
  const { basis } = proposal;
  if (item.issueState !== 'OPEN') return 'The issue is closed.';
  const assignees: string[] = nodesOf(item.assignees).map((user) => user.login);
  const isConcerned = (login: string) => basis.logins.some((other) => sameName(login, other));

  if (basis.trigger === 'claim_requested') {
    const other = assignees.find((login) => !isConcerned(login));
    if (other) return `The issue is now assigned to @${other}.`;
  } else {
    const missing = basis.logins.find((login) => !assignees.some((other) => sameName(login, other)));
    if (missing) return `@${missing} is no longer assigned.`;
    // One API writes bot names with a suffix, the other without
    const before = (basis.assignees ?? []).map((login) => login.replace(/\[bot\]$/, ''));
    const added = assignees.find((login) => !before.some((other) => sameName(login.replace(/\[bot\]$/, ''), other)));
    if (added) return `@${added} is now assigned too.`;
  }
  const [pull] = nodesOf(item.closedByPullRequestsReferences);
  if (pull) return `Pull request #${pull.number} now covers this issue.`;
  return findReply(proposal, item);
}

function findPullChange(proposal: StoredProposal, item: any): string | null {
  const { basis } = proposal;
  if (item.pullState !== 'OPEN') return `The pull request is ${item.pullState === 'MERGED' ? 'merged' : 'closed'}.`;

  switch (basis.trigger) {
    case 'pr_has_conflicts':
      if (item.mergeable === 'MERGEABLE') return 'The conflicts are resolved.';
      if (item.mergeable !== 'CONFLICTING') return 'GitHub is still checking for conflicts. Try again in a minute.';
      return findReply(proposal, item);
    case 'pr_missing_linked_issue':
      if (item.closingIssuesReferences.totalCount > 0) return 'The pull request now links an issue.';
      return item.isDraft ? 'The pull request is a draft now.' : findReply(proposal, item);
    default: {
      if (item.headRefOid !== basis.headSha) return 'New commits were pushed.';
      const decision = (item.reviewDecision ?? 'none').toLowerCase();
      if (decision !== basis.reviewDecision && ['approved', 'changes_requested'].includes(decision)) {
        return 'There is a new review.';
      }
      if (basis.reviewDecision === 'changes_requested' && decision !== 'changes_requested') {
        return 'Changes are no longer requested.';
      }
      const checks = nodesOf(item.commits)[0]?.commit?.statusCheckRollup?.state;
      if (basis.ciStatus === 'failed' && checks === 'SUCCESS') return 'The checks pass now.';
      return findReply(proposal, item);
    }
  }
}

async function send(client: GitHubClient, { target, effect }: StoredProposal): Promise<void> {
  const issue = {
    owner: target.owner,
    repo: target.repo,
    issue_number: target.number,
    // The client repeats failed requests on its own, which could post a comment twice
    request: { retries: 0 },
  };
  switch (effect.type) {
    case 'comment':
      await client.rest.issues.createComment({ ...issue, body: effect.body });
      return;
    case 'add_label':
      await client.rest.issues.addLabels({ ...issue, labels: [effect.label] });
      return;
    case 'assign': {
      const { data } = await client.rest.issues.addAssignees({ ...issue, assignees: [effect.login] });
      // GitHub ignores people it cannot assign, without an error
      if (!data.assignees?.some((user) => sameName(user.login, effect.login))) {
        throw Object.assign(new Error(`@${effect.login} cannot be assigned to this issue.`), { status: 422 });
      }
      return;
    }
    case 'unassign':
      await client.rest.issues.removeAssignees({ ...issue, assignees: effect.logins });
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Applies one approved proposal, after checking that it still fits. Throws with a message for the user. */
export async function executeProposal(client: GitHubClient, proposal: StoredProposal, delay = wait): Promise<void> {
  let { viewer, item } = await readTarget(client, proposal);
  // GitHub works out mergeability on request, so the first answer is often "unknown"
  for (let i = 1; proposal.basis.trigger === 'pr_has_conflicts' && item.mergeable === 'UNKNOWN' && i < MERGEABLE_ATTEMPTS; i++) {
    await delay(MERGEABLE_DELAY_MS);
    ({ item } = await readTarget(client, proposal));
  }

  const isIssue = item.__typename === 'Issue';
  if (isIssue !== proposal.basis.trigger.startsWith('claim_')) throw new NotSentError('It is not the same item any more.');
  const isOpen = (isIssue ? item.issueState : item.pullState) === 'OPEN';
  if (isOpen && isAlreadyApplied(proposal, item, viewer)) return;
  const change = isIssue ? findIssueChange(proposal, item) : findPullChange(proposal, item);
  if (change) throw new NotSentError(change);

  try {
    await send(client, proposal);
  } catch (err: any) {
    if (err.status >= 400 && err.status < 500) throw new Error(`GitHub refused this: ${err.message}`);
    throw new Error(`GitHub did not confirm this. Check GitHub before retrying. (${err.message})`);
  }
}
