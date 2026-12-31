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
import { nodesOf, sameLogin as same } from './common';
import {
  assigneeActivityAt,
  DAY_MS,
  detectClaimRequests,
  includesLogin,
  isBot,
  isBotLogin,
  IssueFact,
  latest,
  MAINTAINER_ROLES,
  OpenIssues,
  readOpenIssues,
  readPages,
  repoKey,
  time,
  wasNotRead,
} from './issue-facts';

export { detectClaimRequests } from './issue-facts';
export type { AssignmentFact, CommentFact, IssueFact, LinkedPullFact } from './issue-facts';

const HOUR_MS = 60 * 60 * 1000;
const PULL_WINDOW_DAYS = 180;
const SEARCH_LIMIT = 1000; // GitHub search never returns more

// Files that most changes touch, so sharing one says nothing about duplicate work
const HOTSPOT_FILE =
  /(^|\/)(readme|changelog|contributing|contributors|license)(\.[a-z]+)?$|(^|\/)(package\.json|npm-shrinkwrap\.json|[^/]*[.-]lock(\.json|\.ya?ml|b)?|go\.sum|package\.resolved)$/i;

export interface PullFact extends ItemRef {
  login: string;
  isBot: boolean;
  avatarUrl?: string;
  state: 'open' | 'merged' | 'closed';
  createdAt: string;
  lastAuthorActivityAt: string;
  firstResponseAt: string | null;
}

const earliest = (dates: string[]) => dates.reduce((a, b) => (time(b) < time(a) ? b : a));
const itemKey = (ref: ItemRef) => `${repoKey(ref)}#${ref.number}`;
const toRef = ({ owner, repo, number }: ItemRef): ItemRef => ({ owner, repo, number });

// ---------------------------------------------------------------------------
// Claims
// ---------------------------------------------------------------------------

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
  now: Date,
  /** Issues that were just read for something else, so GitHub is not asked twice. */
  openIssues?: OpenIssues
): Promise<ContributorSnapshot> {
  const warnings: SyncWarning[] = [];
  const warn = (repository: string, error: string) =>
    warnings.push({ repository, message: `Could not read everything, so some of this is older data: ${error}` });

  const open = openIssues ?? (await readOpenIssues(client));
  const { maintainer } = open;
  if (open.listError) warn('', open.listError);
  const before = belongsTo(previous, maintainer) ? previous! : EMPTY_CONTRIBUTOR_SNAPSHOT;

  const since = new Date(now.getTime() - PULL_WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
  const searchQuery = `is:pr archived:false user:${maintainer} -author:${maintainer} created:>=${since} sort:created-desc`;
  const pullPages = await readPages(
    client,
    PULLS_QUERY,
    { searchQuery },
    (data) => data?.search,
    (node) => !!(node.number && node.repository?.owner && node.reviews && node.comments)
  );
  const nothingRead =
    pullPages.nodes.length === 0 && open.repositories.every((part) => part.error !== null && part.issues.length === 0);
  if (pullPages.error !== null && nothingRead) throw new Error(pullPages.error);

  const claims: IssueClaim[] = [];
  for (const part of open.repositories) {
    for (const issue of part.issues) {
      const claim = toClaim(issue, maintainer, policy, now);
      if (claim) claims.push(claim);
    }
    if (part.error) warn(`${part.owner}/${part.repo}`, part.error);
  }
  claims.push(...before.claims.filter((claim) => wasNotRead(open, claim)));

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
