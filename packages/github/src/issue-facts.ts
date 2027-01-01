import type { Octokit } from 'octokit';
import type { ClaimRequest, IssueMilestone, IssuePerson, ItemRef, RepoRef } from '@cabin/shared';
import { ownWords, readClaimIntent } from './claim-text';
import { errorMessage, graphqlKeepingPartialData, mapLimit, nodesOf, sameLogin as same } from './common';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const MAINTAINER_ROLES = ['OWNER', 'MEMBER', 'COLLABORATOR'];
const EXCERPT_LENGTH = 200;
const REPO_CONCURRENCY = 4;
/** Older comments are not read. */
export const LISTED_COMMENTS = 30;

export interface CommentFact {
  login: string;
  isBot: boolean;
  association: string;
  body: string;
  url: string;
  createdAt: string;
}

export interface AssignmentFact {
  login: string;
  type: 'assigned' | 'unassigned';
  at: string;
}

export interface LinkedPullFact {
  number: number;
  login: string;
  isOpen: boolean;
  title: string;
  url: string;
  isDraft: boolean;
  /** False when the PR only mentions the issue. */
  closesIssue: boolean;
  /** When it was opened. Only known for pull requests that close the issue. */
  createdAt?: string;
  isBot?: boolean;
  at: string;
}

export interface IssueFact extends ItemRef {
  title: string;
  url: string;
  labels: string[];
  createdAt: string;
  updatedAt: string;
  assignees: string[];
  comments: CommentFact[];
  assignments: AssignmentFact[];
  pulls: LinkedPullFact[];
}

/** An issue with everything that is shown about it. */
export interface OpenIssue extends IssueFact {
  author: IssuePerson;
  people: IssuePerson[];
  colouredLabels: { name: string; color: string }[];
  milestone: IssueMilestone | null;
  commentCount: number;
}

export interface RepositoryIssues extends RepoRef {
  issues: OpenIssue[];
  /** False when a page failed or an entry came back without its data. */
  complete: boolean;
  error: string | null;
}

/** The open issues of every repository the user owns, as far as GitHub returned them. */
export interface OpenIssues {
  maintainer: string;
  /** Only repositories that have open issues. */
  repositories: RepositoryIssues[];
  /** Keys of all owned repositories, also those without issues. */
  listed: Set<string>;
  listComplete: boolean;
  listError: string | null;
}

export const includesLogin = (logins: string[], login: string) => logins.some((other) => same(other, login));
export const time = (iso: string) => new Date(iso).getTime();
export const latest = (dates: string[]) => dates.reduce((a, b) => (time(b) > time(a) ? b : a));
export const repoKey = (ref: { owner: string; repo: string }) => `${ref.owner}/${ref.repo}`.toLowerCase();
export const isBotLogin = (login: string) => login.endsWith('[bot]');
export const isBot = (actor: any): boolean => actor?.__typename === 'Bot' || isBotLogin(actor?.login ?? '');

/**
 * Open requests for an issue, oldest first, one per person. A request ends when its author
 * withdraws it, or when they were assigned and later unassigned.
 */
export function detectClaimRequests(
  issue: Pick<IssueFact, 'number' | 'comments' | 'assignments' | 'assignees'>,
  maintainer: string
): ClaimRequest[] {
  const open = new Map<string, ClaimRequest>();
  const events = [
    ...issue.comments.map((comment) => ({ at: time(comment.createdAt), comment, removed: null })),
    ...issue.assignments
      .filter((a) => a.type === 'unassigned')
      .map((a) => ({ at: time(a.at), comment: null, removed: a.login })),
  ].sort((a, b) => a.at - b.at);

  for (const { comment, removed } of events) {
    if (removed) {
      open.delete(removed.toLowerCase());
      continue;
    }
    if (!comment || comment.isBot || comment.association === 'OWNER' || same(comment.login, maintainer)) continue;

    const key = comment.login.toLowerCase();
    const intent = readClaimIntent(comment.body, comment.login, issue.number);
    if (intent === 'withdraw') open.delete(key);
    if (intent === 'claim' && !open.has(key)) {
      open.set(key, {
        login: comment.login,
        commentUrl: comment.url,
        requestedAt: comment.createdAt,
        excerpt: excerptOf(comment.body),
      });
    }
  }
  return [...open.values()].filter((request) => !includesLogin(issue.assignees, request.login));
}

export function excerptOf(body: string): string {
  const text = ownWords(body).replace(/\s+/g, ' ');
  const characters = [...text];
  return characters.length > EXCERPT_LENGTH ? `${characters.slice(0, EXCERPT_LENGTH - 1).join('')}…` : text;
}

/** Newest sign of work by an assignee. Falls back to the issue itself when GitHub lists none. */
export function assigneeActivityAt(issue: IssueFact): string {
  const byAssignee = (login: string) => includesLogin(issue.assignees, login);
  const dates = [
    ...issue.comments.filter((c) => byAssignee(c.login)).map((c) => c.createdAt),
    ...issue.assignments.filter((a) => a.type === 'assigned' && byAssignee(a.login)).map((a) => a.at),
    ...issue.pulls.filter((p) => byAssignee(p.login)).map((p) => p.at),
  ];
  return dates.length > 0 ? latest(dates) : issue.updatedAt;
}

/** Shared by the list and the detail view, which differ only in how many comments they need. */
export const issueFields = (comments: number) => `
    number title url createdAt updatedAt
    author { __typename login avatarUrl }
    milestone { number title dueOn }
    labels(first: 20) { nodes { name color } }
    assignees(first: 10) { nodes { login avatarUrl } }
    comments(last: ${comments}) {
      totalCount
      nodes { databaseId body url createdAt authorAssociation author { __typename login avatarUrl } }
    }
    closedByPullRequestsReferences(first: 20, includeClosedPrs: false) {
      nodes { number title url isDraft state createdAt updatedAt author { __typename login } repository { nameWithOwner } }
    }
    assignments: timelineItems(last: 20, itemTypes: [ASSIGNED_EVENT, UNASSIGNED_EVENT]) {
      nodes {
        __typename
        ... on AssignedEvent { createdAt assignee { ... on User { login } } }
        ... on UnassignedEvent { createdAt assignee { ... on User { login } } }
      }
    }
    mentions: timelineItems(last: 20, itemTypes: [CROSS_REFERENCED_EVENT]) {
      nodes {
        ... on CrossReferencedEvent {
          createdAt
          source { ... on PullRequest { number title url isDraft state author { __typename login } repository { nameWithOwner } } }
        }
      }
    }
`;

const REPOSITORIES_QUERY = `
  query CabinOwnedRepositories($cursor: String) {
    viewer {
      login
      repositories(first: 100, after: $cursor, ownerAffiliations: OWNER, affiliations: OWNER, isArchived: false, hasIssuesEnabled: true) {
        pageInfo { hasNextPage endCursor }
        nodes { name owner { login } issues(states: OPEN) { totalCount } }
      }
    }
  }
`;

const ISSUES_QUERY = `
  query CabinOpenIssues($owner: String!, $repo: String!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      issues(states: OPEN, first: 50, after: $cursor, orderBy: { field: CREATED_AT, direction: DESC }) {
        pageInfo { hasNextPage endCursor }
        nodes {
          ${issueFields(LISTED_COMMENTS)}
        }
      }
    }
  }
`;

export interface Pages {
  nodes: any[];
  /** False when a page failed or an entry came back without its data. */
  complete: boolean;
  error: string | null;
  first: any;
}

export async function readPages(
  client: Octokit,
  query: string,
  variables: Record<string, unknown>,
  pick: (data: any) => any,
  isWhole: (node: any) => boolean
): Promise<Pages> {
  const pages: Pages = { nodes: [], complete: true, error: null, first: null };
  let cursor: string | null = null;
  try {
    do {
      const { data, errors } = await graphqlKeepingPartialData(
        client,
        query,
        { ...variables, cursor },
        (partial) => !!pick(partial)?.nodes
      );
      const error = errors[0]?.message ?? null;
      const connection = pick(data);
      if (!connection) throw new Error('GitHub returned no data.');
      const whole = nodesOf(connection).filter(isWhole);
      if (whole.length < connection.nodes.length) {
        pages.complete = false;
        pages.error ??= error ?? 'GitHub left out some entries.';
      }
      pages.first ??= data;
      pages.error ??= error;
      pages.nodes.push(...whole);
      cursor = connection.pageInfo?.hasNextPage ? connection.pageInfo.endCursor : null;
    } while (cursor);
  } catch (err) {
    pages.complete = false;
    pages.error = errorMessage(err);
  }
  return pages;
}

export function toOpenIssue(owner: string, repo: string, node: any): OpenIssue {
  const inRepo = (pull: any) => pull?.number && same(pull.repository?.nameWithOwner ?? '', `${owner}/${repo}`);
  const closing: LinkedPullFact[] = nodesOf(node.closedByPullRequestsReferences)
    .filter(inRepo)
    .map((pull) => ({
      number: pull.number,
      login: pull.author?.login ?? 'unknown',
      title: pull.title,
      url: pull.url,
      isDraft: !!pull.isDraft,
      isOpen: pull.state === 'OPEN',
      closesIssue: true,
      createdAt: pull.createdAt,
      ...(isBot(pull.author) && { isBot: true }),
      at: pull.updatedAt,
    }));
  const mentioning: LinkedPullFact[] = nodesOf(node.mentions)
    .filter((event) => inRepo(event.source) && !closing.some((pull) => pull.number === event.source.number))
    .map((event) => ({
      number: event.source.number,
      login: event.source.author?.login ?? 'unknown',
      title: event.source.title,
      url: event.source.url,
      isDraft: !!event.source.isDraft,
      isOpen: event.source.state === 'OPEN',
      closesIssue: false,
      at: event.createdAt,
    }));

  return {
    owner,
    repo,
    number: node.number,
    title: node.title,
    url: node.url,
    labels: nodesOf(node.labels).map((label) => label.name),
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    assignees: nodesOf(node.assignees).map((user) => user.login),
    comments: nodesOf(node.comments)
      .filter((comment) => comment.author?.login)
      .map((comment) => ({
        login: comment.author.login,
        isBot: isBot(comment.author),
        association: comment.authorAssociation,
        body: comment.body ?? '',
        url: comment.url,
        createdAt: comment.createdAt,
      })),
    assignments: nodesOf(node.assignments)
      .filter((event) => event.assignee?.login)
      .map((event) => ({
        login: event.assignee.login,
        type: event.__typename === 'UnassignedEvent' ? 'unassigned' : 'assigned',
        at: event.createdAt,
      })),
    pulls: [...closing, ...mentioning],
    author: toPerson(node.author),
    people: nodesOf(node.assignees).map(toPerson),
    colouredLabels: nodesOf(node.labels).map(({ name, color }) => ({ name, color })),
    milestone: toMilestone(node.milestone),
    commentCount: node.comments?.totalCount ?? nodesOf(node.comments).length,
  };
}

export const toPerson = (actor: any): IssuePerson => ({
  login: actor?.login ?? 'ghost', // GitHub's own name for deleted accounts
  avatarUrl: actor?.avatarUrl || undefined,
});

export const toMilestone = (node: any): IssueMilestone | null =>
  node ? { number: node.number, title: node.title, dueOn: node.dueOn ?? null } : null;

/** Reads the open issues once for everything that is derived from them. Throws when the user is unknown. */
export async function readOpenIssues(client: Octokit): Promise<OpenIssues> {
  const list = await readPages(
    client,
    REPOSITORIES_QUERY,
    {},
    (data) => data?.viewer?.repositories,
    (node) => !!node.issues && !!node.owner
  );
  const maintainer: string | undefined = list.first?.viewer?.login;
  if (!maintainer) throw new Error(list.error ?? 'GitHub did not say whose token this is.');

  const refs = list.nodes.map((node) => ({ owner: node.owner.login as string, repo: node.name as string }));
  const withIssues = refs.filter((_, index) => list.nodes[index].issues.totalCount > 0);
  const repositories = await mapLimit(withIssues, REPO_CONCURRENCY, async (ref) => {
    const { nodes, complete, error } = await readPages(
      client,
      ISSUES_QUERY,
      ref,
      (data) => data?.repository?.issues,
      (issue) => !!(issue.number && issue.comments && issue.assignees && issue.closedByPullRequestsReferences)
    );
    return { ...ref, issues: nodes.map((node) => toOpenIssue(ref.owner, ref.repo, node)), complete, error };
  });
  return {
    maintainer,
    repositories,
    listed: new Set(refs.map(repoKey)),
    listComplete: list.complete,
    listError: list.error,
  };
}

/** True when GitHub failed to return this issue, so earlier data about it is the best there is. */
export function wasNotRead(open: OpenIssues, ref: ItemRef): boolean {
  if (!open.listed.has(repoKey(ref))) return !open.listComplete;
  const part = open.repositories.find((repository) => repoKey(repository) === repoKey(ref));
  return !!part && !part.complete && !part.issues.some((issue) => issue.number === ref.number);
}
