import type { Octokit } from 'octokit';
import type {
  ClaimRequest,
  ClaimState,
  ContributorPolicy,
  ContributorSnapshot,
  ContributorSummary,
  InboxItem,
  InboxSnapshot,
  IssueClaim,
  ItemRef,
  PullOverlap,
  SyncWarning,
} from '@cabin/shared';
import { ownWords, readClaimIntent } from './claim-text';
import { errorMessage, graphqlKeepingPartialData } from './common';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const PULL_WINDOW_DAYS = 180;
const SEARCH_LIMIT = 1000; // GitHub search never returns more
const EXCERPT_LENGTH = 200;
const REPO_CONCURRENCY = 4;
const MAINTAINER_ROLES = ['OWNER', 'MEMBER', 'COLLABORATOR'];

// Files that most changes touch, so sharing one says nothing about duplicate work
const HOTSPOT_FILE =
  /(^|\/)(readme|changelog|contributing|contributors|license)(\.[a-z]+)?$|(^|\/)(package\.json|npm-shrinkwrap\.json|[^/]*[.-]lock(\.json|\.ya?ml|b)?|go\.sum|package\.resolved)$/i;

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
  /** False when the PR only mentions the issue. */
  closesIssue: boolean;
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

export interface PullFact extends ItemRef {
  login: string;
  isBot: boolean;
  avatarUrl?: string;
  state: 'open' | 'merged' | 'closed';
  createdAt: string;
  lastAuthorActivityAt: string;
  firstResponseAt: string | null;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const includesLogin = (logins: string[], login: string) => logins.some((other) => same(other, login));
const time = (iso: string) => new Date(iso).getTime();
const latest = (dates: string[]) => dates.reduce((a, b) => (time(b) > time(a) ? b : a));
const earliest = (dates: string[]) => dates.reduce((a, b) => (time(b) < time(a) ? b : a));
const repoKey = (ref: { owner: string; repo: string }) => `${ref.owner}/${ref.repo}`.toLowerCase();
const itemKey = (ref: ItemRef) => `${repoKey(ref)}#${ref.number}`;
const toRef = ({ owner, repo, number }: ItemRef): ItemRef => ({ owner, repo, number });
const isBotLogin = (login: string) => login.endsWith('[bot]');

// ---------------------------------------------------------------------------
// Claims
// ---------------------------------------------------------------------------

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

function excerptOf(body: string): string {
  const text = ownWords(body).replace(/\s+/g, ' ');
  const characters = [...text];
  return characters.length > EXCERPT_LENGTH ? `${characters.slice(0, EXCERPT_LENGTH - 1).join('')}…` : text;
}

/** Newest sign of work by an assignee. Falls back to the issue itself when GitHub lists none. */
function assigneeActivityAt(issue: IssueFact): string {
  const byAssignee = (login: string) => includesLogin(issue.assignees, login);
  const dates = [
    ...issue.comments.filter((c) => byAssignee(c.login)).map((c) => c.createdAt),
    ...issue.assignments.filter((a) => a.type === 'assigned' && byAssignee(a.login)).map((a) => a.at),
    ...issue.pulls.filter((p) => byAssignee(p.login)).map((p) => p.at),
  ];
  return dates.length > 0 ? latest(dates) : issue.updatedAt;
}

/** Null when nobody works on the issue and nobody asked for it. */
export function claimState(
  issue: IssueFact,
  requests: ClaimRequest[],
  policy: ContributorPolicy,
  now: Date
): ClaimState | null {
  if (issue.pulls.some((pull) => pull.isOpen && pull.closesIssue)) return 'in_review';
  if (issue.assignees.length > 0) {
    if (issue.pulls.some((pull) => pull.isOpen && includesLogin(issue.assignees, pull.login))) return 'active';
    const idleMs = now.getTime() - time(assigneeActivityAt(issue));
    return idleMs >= policy.claimInactiveDays * DAY_MS ? 'inactive' : 'active';
  }
  return requests.length > 0 ? 'unassigned_request' : null;
}

function toClaim(issue: IssueFact, maintainer: string, policy: ContributorPolicy, now: Date): IssueClaim | null {
  const requests = detectClaimRequests(issue, maintainer);
  const state = claimState(issue, requests, policy, now);
  if (!state) return null;

  // The maintainer's own work is not a contributor claim
  const isOwnWork = issue.assignees.length > 0 && issue.assignees.every((login) => same(login, maintainer));
  if (isOwnWork && state !== 'in_review' && requests.length === 0) return null;

  const linked = issue.pulls.filter((pull) => pull.isOpen && pull.closesIssue);
  const activity = [
    ...requests.map((request) => request.requestedAt),
    ...linked.map((pull) => pull.at),
    ...(issue.assignees.length > 0 ? [assigneeActivityAt(issue)] : []),
  ];
  return {
    ...toRef(issue),
    title: issue.title,
    url: issue.url,
    labels: issue.labels,
    state,
    assignees: issue.assignees,
    requests,
    linkedPullRequests: linked.map((pull) => pull.number).sort((a, b) => a - b),
    // While assigned, only the assignee's own activity counts
    lastActivityAt: state === 'active' || state === 'inactive' ? assigneeActivityAt(issue) : latest(activity),
  };
}

// ---------------------------------------------------------------------------
// Overlaps
// ---------------------------------------------------------------------------

export function findOverlaps(items: InboxItem[]): PullOverlap[] {
  const byRepo = new Map<string, InboxItem[]>();
  for (const item of items) byRepo.set(repoKey(item), [...(byRepo.get(repoKey(item)) ?? []), item]);

  const overlaps: PullOverlap[] = [];
  for (const group of byRepo.values()) {
    const pulls = [...group].sort((a, b) => a.number - b.number);
    const files = new Map(pulls.map((p) => [p.number, new Set(p.files.filter((path) => !HOTSPOT_FILE.test(path)))]));
    pulls.forEach((first, index) => {
      for (const second of pulls.slice(index + 1)) {
        const pair = { owner: first.owner, repo: first.repo, pullRequests: [first.number, second.number] as [number, number] };
        const issues = first.closingIssues.filter((number) => second.closingIssues.includes(number));
        if (issues.length > 0) {
          overlaps.push({ ...pair, kind: 'same_issue', shared: [...new Set(issues)].map((number) => `#${number}`) });
        }
        if (same(first.author, second.author)) continue;
        const paths = [...files.get(first.number)!].filter((path) => files.get(second.number)!.has(path));
        if (paths.length > 0) overlaps.push({ ...pair, kind: 'same_files', shared: paths.sort() });
      }
    });
  }
  // Two PRs for one issue is the stronger signal
  return overlaps.sort((a, b) => Number(a.kind === 'same_files') - Number(b.kind === 'same_files'));
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export interface SummaryInput {
  maintainer: string;
  /** Null when GitHub could not list them: the counts then come from `previous`. */
  pulls: PullFact[] | null;
  inbox: InboxSnapshot;
  claims: IssueClaim[];
  previous: ContributorSummary[];
  policy: ContributorPolicy;
}

export function summariseContributors(input: SummaryInput): ContributorSummary[] {
  const { maintainer, pulls, inbox, claims, previous, policy } = input;
  interface Draft {
    login: string;
    avatarUrl?: string;
    pulls: PullFact[];
    open: Map<string, ItemRef>;
    claims: ItemRef[];
    dates: string[];
  }
  const people = new Map<string, Draft>();
  const person = (login: string): Draft | null => {
    if (login === 'unknown' || isBotLogin(login) || same(login, maintainer)) return null;
    const key = login.toLowerCase();
    if (!people.has(key)) people.set(key, { login, pulls: [], open: new Map(), claims: [], dates: [] });
    return people.get(key)!;
  };

  const finished = new Set((pulls ?? []).filter((pull) => pull.state !== 'open').map(itemKey));
  for (const pull of pulls ?? []) {
    const author = pull.isBot ? null : person(pull.login);
    if (!author) continue;
    author.avatarUrl ??= pull.avatarUrl;
    author.pulls.push(pull);
    author.dates.push(pull.createdAt, pull.lastAuthorActivityAt);
    if (pull.state === 'open') author.open.set(itemKey(pull), toRef(pull));
  }
  // The inbox also has open PRs from before the search window
  for (const item of inbox.items) {
    const author = item.authorIsBot || finished.has(itemKey(item)) ? null : person(item.author);
    if (!author) continue;
    author.avatarUrl ??= item.authorAvatarUrl;
    author.dates.push(item.createdAt);
    author.open.set(itemKey(item), toRef(item));
  }
  for (const claim of claims) {
    for (const login of claim.assignees) {
      const assignee = person(login);
      if (!assignee) continue;
      assignee.claims.push(toRef(claim));
      if (claim.assignees.length === 1 && claim.state !== 'in_review') assignee.dates.push(claim.lastActivityAt);
    }
    for (const request of claim.requests) person(request.login)?.dates.push(request.requestedAt);
  }
  if (!pulls) previous.forEach((summary) => person(summary.login));

  return [...people.entries()]
    .map(([key, draft]) => {
      const before = previous.find((summary) => same(summary.login, key));
      const keep = pulls ? undefined : before;
      const dates = [...draft.dates, ...(before ? [before.firstSeenAt, before.lastActiveAt] : [])];
      const open = keep && !inbox.fetchedAt ? keep.openPullRequests : [...draft.open.values()];
      const responseHours = draft.pulls
        .filter((pull) => pull.firstResponseAt)
        .map((pull) => (time(pull.firstResponseAt!) - time(pull.createdAt)) / HOUR_MS);
      return {
        login: draft.login,
        avatarUrl: draft.avatarUrl ?? before?.avatarUrl,
        openPullRequests: open,
        mergedCount: keep?.mergedCount ?? draft.pulls.filter((pull) => pull.state === 'merged').length,
        closedUnmergedCount: keep?.closedUnmergedCount ?? draft.pulls.filter((pull) => pull.state === 'closed').length,
        activeClaims: draft.claims,
        firstSeenAt: dates.length > 0 ? earliest(dates) : '',
        lastActiveAt: dates.length > 0 ? latest(dates) : '',
        medianFirstResponseHours: keep ? keep.medianFirstResponseHours : median(responseHours),
        overClaimLimit: draft.claims.length > policy.maxActiveClaims,
      };
    })
    .filter((summary) => summary.lastActiveAt)
    .sort((a, b) => time(b.lastActiveAt) - time(a.lastActiveAt));
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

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
          number title url createdAt updatedAt
          labels(first: 20) { nodes { name } }
          assignees(first: 10) { nodes { login } }
          comments(last: 30) { nodes { body url createdAt authorAssociation author { __typename login } } }
          closedByPullRequestsReferences(first: 20, includeClosedPrs: false) {
            nodes { number state createdAt updatedAt author { __typename login } repository { nameWithOwner } }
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
                source { ... on PullRequest { number state author { __typename login } repository { nameWithOwner } } }
              }
            }
          }
        }
      }
    }
  }
`;

const PULLS_QUERY = `
  query CabinContributorPulls($searchQuery: String!, $cursor: String) {
    search(query: $searchQuery, type: ISSUE, first: 50, after: $cursor) {
      issueCount
      pageInfo { hasNextPage endCursor }
      nodes {
        ... on PullRequest {
          number state createdAt mergedAt closedAt
          author { __typename login avatarUrl }
          mergedBy { login }
          repository { name owner { login } }
          reviews(first: 20) { nodes { submittedAt authorAssociation author { __typename login } } }
          comments(first: 30) { nodes { createdAt authorAssociation author { __typename login } } }
          recentComments: comments(last: 10) { nodes { createdAt author { __typename login } } }
          commits(last: 1) { nodes { commit { committedDate } } }
        }
      }
    }
  }
`;

const nodesOf = (connection: any): any[] => (connection?.nodes ?? []).filter(Boolean);
const isBot = (actor: any): boolean => actor?.__typename === 'Bot' || isBotLogin(actor?.login ?? '');

interface Pages {
  nodes: any[];
  /** False when a page failed or an entry came back without its data. */
  complete: boolean;
  error: string | null;
  first: any;
}

async function readPages(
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

function toIssueFact(owner: string, repo: string, node: any): IssueFact {
  const inRepo = (pull: any) => pull?.number && same(pull.repository?.nameWithOwner ?? '', `${owner}/${repo}`);
  const closing: LinkedPullFact[] = nodesOf(node.closedByPullRequestsReferences)
    .filter(inRepo)
    .map((pull) => ({
      number: pull.number,
      login: pull.author?.login ?? 'unknown',
      isOpen: pull.state === 'OPEN',
      closesIssue: true,
      at: pull.updatedAt,
    }));
  const mentioning: LinkedPullFact[] = nodesOf(node.mentions)
    .filter((event) => inRepo(event.source) && !closing.some((pull) => pull.number === event.source.number))
    .map((event) => ({
      number: event.source.number,
      login: event.source.author?.login ?? 'unknown',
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
  };
}

function toPullFact(node: any, now: Date): PullFact {
  const login = node.author?.login ?? 'unknown';
  const byAuthor = (entry: any) => same(entry.author?.login ?? '', login);
  const byMaintainer = (entry: any) =>
    !byAuthor(entry) && !isBot(entry.author) && MAINTAINER_ROLES.includes(entry.authorAssociation);

  const responses = [
    ...nodesOf(node.reviews).filter(byMaintainer).map((review) => review.submittedAt),
    ...nodesOf(node.comments).filter(byMaintainer).map((comment) => comment.createdAt),
    // Merging without a comment is an answer too
    node.mergedBy && !same(node.mergedBy.login, login) ? node.mergedAt : null,
  ].filter(Boolean);
  const ownDates = [
    node.createdAt,
    ...[...nodesOf(node.comments), ...nodesOf(node.recentComments)].filter(byAuthor).map((comment) => comment.createdAt),
    ...(node.state === 'OPEN' ? nodesOf(node.commits).map(({ commit }) => commit?.committedDate).filter(Boolean) : []),
  ];

  return {
    owner: node.repository.owner.login,
    repo: node.repository.name,
    number: node.number,
    login,
    isBot: isBot(node.author),
    avatarUrl: node.author?.avatarUrl || undefined,
    state: node.state === 'OPEN' ? 'open' : node.state === 'MERGED' ? 'merged' : 'closed',
    createdAt: node.createdAt,
    // Commit dates come from the author's machine
    lastAuthorActivityAt: latest(ownDates.filter((date) => time(date) <= now.getTime()).concat(node.createdAt)),
    firstResponseAt: responses.length > 0 ? earliest(responses) : null,
  };
}

async function mapLimited<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export const EMPTY_CONTRIBUTOR_SNAPSHOT: ContributorSnapshot = {
  contributors: [],
  claims: [],
  overlaps: [],
  fetchedAt: null,
  warnings: [],
};

/**
 * Reads claims and contributor activity on the repositories the user owns. A part that GitHub fails
 * to return keeps its data from `previous` and adds a warning. Throws when nothing could be read.
 */
export async function fetchContributorData(
  client: Octokit,
  inbox: InboxSnapshot,
  policy: ContributorPolicy,
  previous: ContributorSnapshot | null,
  now: Date
): Promise<ContributorSnapshot> {
  const warnings: SyncWarning[] = [];
  const warn = (repository: string, error: string) =>
    warnings.push({ repository, message: `Could not read everything, so some of this is older data: ${error}` });

  const repositories = await readPages(
    client,
    REPOSITORIES_QUERY,
    {},
    (data) => data?.viewer?.repositories,
    (node) => !!node.issues && !!node.owner
  );
  const maintainer: string | undefined = repositories.first?.viewer?.login;
  if (!maintainer) throw new Error(repositories.error ?? 'GitHub did not say whose token this is.');
  if (repositories.error) warn('', repositories.error);
  const before = belongsTo(previous, maintainer) ? previous! : EMPTY_CONTRIBUTOR_SNAPSHOT;

  const since = new Date(now.getTime() - PULL_WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
  const searchQuery = `is:pr archived:false user:${maintainer} -author:${maintainer} created:>=${since} sort:created-desc`;
  const [pullPages, issuePages] = await Promise.all([
    readPages(
      client,
      PULLS_QUERY,
      { searchQuery },
      (data) => data?.search,
      (node) => !!(node.number && node.repository?.owner && node.reviews && node.comments)
    ),
    mapLimited(
      repositories.nodes.filter((node) => node.issues.totalCount > 0),
      REPO_CONCURRENCY,
      async (node) => {
        const ref = { owner: node.owner.login as string, repo: node.name as string };
        const pages = await readPages(
          client,
          ISSUES_QUERY,
          ref,
          (data) => data?.repository?.issues,
          (issue) => !!(issue.number && issue.comments && issue.assignees && issue.closedByPullRequestsReferences)
        );
        return { ref, pages };
      }
    ),
  ]);
  const readNothing = (pages: Pages) => pages.error !== null && pages.nodes.length === 0;
  if (readNothing(pullPages) && issuePages.every(({ pages }) => readNothing(pages))) {
    throw new Error(pullPages.error!);
  }

  const claims: IssueClaim[] = [];
  for (const { ref, pages } of issuePages) {
    for (const node of pages.nodes) {
      const claim = toClaim(toIssueFact(ref.owner, ref.repo, node), maintainer, policy, now);
      if (claim) claims.push(claim);
    }
    if (pages.error) warn(`${ref.owner}/${ref.repo}`, pages.error);
    if (!pages.complete) {
      const read = new Set(pages.nodes.map((node) => node.number));
      claims.push(...before.claims.filter((claim) => repoKey(claim) === repoKey(ref) && !read.has(claim.number)));
    }
  }
  if (!repositories.complete) {
    const listed = new Set(repositories.nodes.map((node) => repoKey({ owner: node.owner.login, repo: node.name })));
    claims.push(...before.claims.filter((claim) => !listed.has(repoKey(claim))));
  }

  if (pullPages.error) warn('', pullPages.error);
  if (pullPages.first?.search?.issueCount > SEARCH_LIMIT) {
    warnings.push({
      repository: '',
      message: `Only the newest ${SEARCH_LIMIT} pull requests of the last ${PULL_WINDOW_DAYS} days are counted.`,
    });
  }
  const usePreviousPulls = !pullPages.complete && before.contributors.length > 0;

  return {
    contributors: summariseContributors({
      maintainer,
      pulls: usePreviousPulls ? null : pullPages.nodes.map((node) => toPullFact(node, now)),
      inbox,
      claims,
      previous: before.contributors,
      policy,
    }),
    claims,
    overlaps: inbox.fetchedAt ? findOverlaps(inbox.items) : before.overlaps,
    fetchedAt: now.toISOString(),
    warnings,
  };
}

/** A token for another account must not inherit this account's data. */
function belongsTo(snapshot: ContributorSnapshot | null, maintainer: string): boolean {
  if (!snapshot) return false;
  const refs = [
    ...snapshot.claims,
    ...snapshot.overlaps,
    ...snapshot.contributors.flatMap((person) => [...person.openPullRequests, ...person.activeClaims]),
  ];
  return refs.every((ref) => same(ref.owner, maintainer));
}
