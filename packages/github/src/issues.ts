import type { Octokit } from 'octokit';
import type {
  ClaimRequest,
  ContributorPolicy,
  IssueDetail,
  IssueItem,
  IssueOptions,
  IssueSnapshot,
  IssueStage,
  ItemRef,
  RepoRef,
  SyncWarning,
} from '@cabin/shared';
import { asksMaintainer, readClaimIntent } from './claim-text';
import { errorMessage, nodesOf, sameLogin } from './common';
import {
  assigneeActivityAt,
  CommentFact,
  DAY_MS,
  detectClaimRequests,
  includesLogin,
  issueFields,
  IssueFact,
  MAINTAINER_ROLES,
  OpenIssue,
  OpenIssues,
  readOpenIssues,
  readPages,
  time,
  toMilestone,
  toOpenIssue,
  toPerson,
  wasNotRead,
} from './issue-facts';

const DETAIL_COMMENTS = 100;

const ISSUE_QUERY = `
  query CabinIssueDetail($owner: String!, $repo: String!, $number: Int!) {
    viewer { login }
    repository(owner: $owner, name: $repo) {
      issue(number: $number) {
        state
        body
        ${issueFields(DETAIL_COMMENTS)}
      }
    }
  }
`;

const optionsQuery = (name: string, connection: string, fields: string) => `
  query Cabin${name}($owner: String!, $repo: String!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      options: ${connection} {
        pageInfo { hasNextPage endCursor }
        nodes { ${fields} }
      }
    }
  }
`;
const LABELS_QUERY = optionsQuery('IssueLabels', 'labels(first: 100, after: $cursor)', 'name color');
const MILESTONES_QUERY = optionsQuery(
  'IssueMilestones',
  'milestones(first: 100, after: $cursor, states: OPEN)',
  'number title dueOn'
);
const ASSIGNABLE_QUERY = optionsQuery('IssueAssignable', 'assignableUsers(first: 100, after: $cursor)', 'login avatarUrl');

// ---------------------------------------------------------------------------
// Stage
// ---------------------------------------------------------------------------

export interface StageFacts extends IssueFact {
  maintainer: string;
}

export interface StageDecision {
  stage: IssueStage;
  /** Plain sentence for the maintainer. */
  reason: string;
  requests: ClaimRequest[];
  awaitingReply: boolean;
  idleDays: number | null;
}

const isMaintainer = (comment: Pick<CommentFact, 'login' | 'association'>, maintainer: string): boolean =>
  sameLogin(comment.login, maintainer) || MAINTAINER_ROLES.includes(comment.association);

/** The comment that waits for an answer. Requests for the issue are skipped, since they answer nothing. */
export function findUnanswered(issue: StageFacts): CommentFact | null {
  const newest = [...issue.comments]
    .sort((a, b) => time(b.createdAt) - time(a.createdAt))
    .find(
      (comment) =>
        !comment.isBot &&
        (isMaintainer(comment, issue.maintainer) ||
          readClaimIntent(comment.body, comment.login, issue.number) === null ||
          asksMaintainer(comment.body, comment.login, issue.maintainer, issue.number))
    );
  if (!newest || isMaintainer(newest, issue.maintainer)) return null;
  return asksMaintainer(newest.body, newest.login, issue.maintainer, issue.number) ? newest : null;
}

const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? '' : 's'}`;
const listLogins = (logins: string[]) => logins.map((login) => `@${login}`).join(', ');
const listPulls = (numbers: number[]) =>
  `${numbers.length === 1 ? 'Pull request' : 'Pull requests'} ${numbers.map((number) => `#${number}`).join(', ')}`;

/** Where an issue stands. An unanswered question comes first, then an open pull request, then who works on it. */
export function decideStage(facts: StageFacts, policy: ContributorPolicy, now: Date): StageDecision {
  const { assignees, pulls, maintainer } = facts;
  const requests = detectClaimRequests(facts, maintainer);
  const question = findUnanswered(facts);
  const idleDays =
    assignees.length > 0
      ? Math.max(0, Math.floor((now.getTime() - time(assigneeActivityAt(facts))) / DAY_MS))
      : null;
  const decide = (stage: IssueStage, reason: string): StageDecision => ({
    stage,
    reason,
    requests,
    awaitingReply: question !== null,
    idleDays,
  });

  if (question) return decide('needs_you', `@${question.login} is waiting for an answer.`);

  const closing = pulls.filter((pull) => pull.isOpen && pull.closesIssue);
  if (closing.length > 0) {
    const ready = closing.filter((pull) => !pull.isDraft);
    const shown = listPulls((ready.length > 0 ? ready : closing).map((pull) => pull.number));
    const verb = (ready.length || closing.length) === 1 ? 'closes' : 'close';
    return ready.length > 0
      ? decide('in_review', `${shown} ${verb} this issue.`)
      : decide('in_progress', `${shown} ${closing.length === 1 ? 'is still a draft' : 'are still drafts'}.`);
  }

  if (idleDays !== null) {
    const isOwn = assignees.every((login) => sameLogin(login, maintainer));
    const who = isOwn ? 'You' : listLogins(assignees);
    const hasOpenPull = pulls.some((pull) => pull.isOpen && includesLogin(assignees, pull.login));
    if (idleDays >= policy.claimInactiveDays && !hasOpenPull) {
      const verb = isOwn || assignees.length > 1 ? 'have' : 'has';
      return decide('needs_you', `${who} ${verb} been quiet for ${count(idleDays, 'day')}.`);
    }
    return decide('in_progress', isOwn || assignees.length > 1 ? `${who} are working on it.` : `${who} is working on it.`);
  }

  if (requests.length === 1) return decide('needs_you', `@${requests[0].login} asked to work on this.`);
  if (requests.length > 1) return decide('needs_you', `${requests.length} people asked to work on this.`);
  return decide('free', 'Nobody is working on this.');
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

const PRIORITY_LABEL = /^(?:priority|prio|severity)\s*[:/=-]?\s*(\w+)$|^(\w+)[\s-]+priority$|^(p[0-4])$/i;
const PRIORITY_WORDS: Record<string, IssueItem['priority']> = {
  critical: 'high',
  urgent: 'high',
  highest: 'high',
  high: 'high',
  p0: 'high',
  p1: 'high',
  medium: 'medium',
  normal: 'medium',
  moderate: 'medium',
  p2: 'medium',
  low: 'low',
  lowest: 'low',
  minor: 'low',
  p3: 'low',
  p4: 'low',
};

/** The highest priority that a label names. */
export function readPriority(labels: string[]): IssueItem['priority'] {
  const found = labels.map((label) => {
    const match = PRIORITY_LABEL.exec(label.trim());
    return match ? PRIORITY_WORDS[(match[1] ?? match[2] ?? match[3]).toLowerCase()] : undefined;
  });
  return (['high', 'medium', 'low'] as const).find((priority) => found.includes(priority)) ?? null;
}

function toIssueItem(issue: OpenIssue, maintainer: string, policy: ContributorPolicy, now: Date): IssueItem {
  return {
    owner: issue.owner,
    repo: issue.repo,
    number: issue.number,
    title: issue.title,
    url: issue.url,
    author: issue.author,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
    labels: issue.colouredLabels,
    priority: readPriority(issue.labels),
    assignees: issue.people,
    milestone: issue.milestone,
    commentCount: issue.commentCount,
    linkedPullRequests: issue.pulls
      .filter((pull) => pull.isOpen && pull.closesIssue)
      .map(({ number, title, url, isDraft }) => ({ number, title, url, isDraft })),
    ...decideStage({ ...issue, maintainer }, policy, now),
  };
}

/**
 * Every open issue on the repositories the user owns. What GitHub fails to return keeps its data from
 * `previous` and adds a warning. Throws when nothing could be read.
 */
export async function fetchIssues(
  client: Octokit,
  policy: ContributorPolicy,
  previous: IssueSnapshot | null,
  now: Date,
  openIssues?: OpenIssues
): Promise<IssueSnapshot> {
  const open = openIssues ?? (await readOpenIssues(client));
  const parts = open.repositories;
  if (parts.length > 0 && parts.every((part) => part.error !== null && part.issues.length === 0)) {
    throw new Error(parts[0].error!);
  }

  const warnings: SyncWarning[] = [];
  const warn = (repository: string, error: string) =>
    warnings.push({ repository, message: `Could not read every issue, so some of this is older data: ${error}` });
  if (open.listError) warn('', open.listError);
  for (const { owner, repo, error } of parts) if (error) warn(`${owner}/${repo}`, error);

  return {
    items: [
      ...parts.flatMap((part) => part.issues.map((issue) => toIssueItem(issue, open.maintainer, policy, now))),
      // A token for another account must not inherit this account's data
      ...(previous?.items ?? []).filter((item) => sameLogin(item.owner, open.maintainer) && wasNotRead(open, item)),
    ],
    fetchedAt: now.toISOString(),
    warnings,
  };
}

export async function fetchIssueDetail(
  client: Octokit,
  { owner, repo, number }: ItemRef,
  policy: ContributorPolicy,
  now: Date
): Promise<IssueDetail> {
  let data: any;
  try {
    data = await client.graphql(ISSUE_QUERY, { owner, repo, number });
  } catch (err) {
    throw new Error(`Issue ${owner}/${repo}#${number} could not be read: ${errorMessage(err)}`);
  }
  const node = data.repository?.issue;
  if (!node) throw new Error(`Issue ${owner}/${repo}#${number} was not found.`);

  const maintainer: string = data.viewer.login;
  const item = toIssueItem(toOpenIssue(owner, repo, node), maintainer, policy, now);
  const isOpen = node.state === 'OPEN';
  const comments = nodesOf(node.comments);
  return {
    item: isOpen ? item : { ...item, reason: 'This issue is closed.' },
    state: isOpen ? 'open' : 'closed',
    body: node.body ?? '',
    comments: comments.map((comment) => {
      const author = toPerson(comment.author);
      return {
        id: comment.databaseId,
        author,
        isMaintainer: isMaintainer({ login: author.login, association: comment.authorAssociation }, maintainer),
        body: comment.body ?? '',
        createdAt: comment.createdAt,
        url: comment.url,
      };
    }),
    commentsTruncated: node.comments.totalCount > comments.length,
  };
}

async function readOptions(
  client: Octokit,
  query: string,
  { owner, repo }: RepoRef,
  extra: Record<string, unknown> = {}
): Promise<any[]> {
  const variables = { owner, repo, ...extra };
  const { nodes, error } = await readPages(client, query, variables, (data) => data?.repository?.options, Boolean);
  if (error) throw new Error(`The options of ${owner}/${repo} could not be read: ${error}`);
  return nodes;
}

/** `extra` can carry Octokit request options. */
export async function fetchLabels(
  client: Octokit,
  repo: RepoRef,
  extra?: Record<string, unknown>
): Promise<IssueOptions['labels']> {
  return (await readOptions(client, LABELS_QUERY, repo, extra)).map(({ name, color }) => ({ name, color }));
}

/** Labels, open milestones and people who can be assigned. */
export async function fetchIssueOptions(client: Octokit, repo: RepoRef): Promise<IssueOptions> {
  const [labels, milestones, assignable] = await Promise.all([
    fetchLabels(client, repo),
    readOptions(client, MILESTONES_QUERY, repo),
    readOptions(client, ASSIGNABLE_QUERY, repo),
  ]);
  return { labels, milestones: milestones.map((node) => toMilestone(node)!), assignable: assignable.map(toPerson) };
}
