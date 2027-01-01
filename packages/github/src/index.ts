import { Octokit } from 'octokit';
import { PullRequest, CheckStatus } from '@cabin/shared';
import { ACTOR_FIELDS, actorLogin, graphqlKeepingPartialData, mapCiStatus, nodesOf, redactSecrets, sameLogin } from './common';
import { InlineReview, ReviewEvent, submitReview } from './submit-review';

export { isRateLimit, redactSecrets, sameLogin } from './common';
export * from './inbox';
export * from './inbox-actions';
export * from './workspace';
export * from './activity';

export * from './contributors';
export * from './claim-actions';
export * from './issue-facts';
export * from './issues';
export * from './issue-actions';
export * from './issue-templates';

export * from './weekly-report';
export * from './pull-diff';
export * from './repository-files';
export * from './review-context';
export * from './submit-review';
export * from './conversations';

const PAGE_SIZE = 100;
const SEARCH_PAGE_SIZE = 25; // Larger pages of these nested nodes risk GitHub query timeouts
const STALE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

const SEARCH_QUERY = `
  query CabinPullRequestSearch($searchQuery: String!, $first: Int!, $cursor: String) {
    search(query: $searchQuery, type: ISSUE, first: $first, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        ... on PullRequest {
          number
          title
          body
          createdAt
          updatedAt
          mergeable
          headRefName
          baseRefName
          author { ${ACTOR_FIELDS} }
          repository { name owner { login } }
          labels(first: 50) { nodes { name } }
          assignees(first: 50) { nodes { login } }
          reviewRequests(first: 50) { nodes { requestedReviewer { ... on User { login } } } }
          reviews(last: 10) { nodes { submittedAt author { login } } }
          comments(last: 10) { nodes { createdAt author { login } } }
          commits(last: 10) {
            nodes { commit { committedDate author { user { login } } committer { user { login } } } }
          }
          headCommit: commits(last: 1) {
            nodes {
              commit {
                statusCheckRollup {
                  state
                  contexts(first: 100) {
                    pageInfo { hasNextPage }
                    nodes {
                      __typename
                      ... on CheckRun { status conclusion }
                      ... on StatusContext { state }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

const REVIEW_THREADS_QUERY = `
  query CabinReviewThreads($owner: String!, $repo: String!, $prNumber: Int!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $prNumber) {
        reviewThreads(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes { isResolved }
        }
      }
    }
  }
`;

/** Log sink for Octokit. Objects are reduced to their message, since they can carry request headers. */
export function createSafeLog(token: string, sink: Pick<Console, 'warn' | 'error'> = console) {
  const format = (args: unknown[]) =>
    args
      .map((arg) => (typeof arg === 'string' ? arg : arg instanceof Error ? arg.message : '[object]'))
      .map((text) => redactSecrets(text, token))
      .join(' ');
  return {
    debug: () => {},
    info: () => {},
    warn: (...args: unknown[]) => sink.warn('[GitHub]', format(args)),
    error: (...args: unknown[]) => sink.error('[GitHub]', format(args)),
  };
}

function mapMergeable(mergeable?: string | null): CheckStatus {
  if (mergeable === 'MERGEABLE') return 'passed';
  if (mergeable === 'CONFLICTING') return 'failed';
  return 'pending';
}

function belongsInQueue(node: any, username: string): boolean {
  if (sameLogin(node.repository.owner.login, username)) return true;

  const isReviewRequested = nodesOf(node.reviewRequests).some((r) => sameLogin(r.requestedReviewer?.login, username));
  const isAssignee = nodesOf(node.assignees).some((a) => sameLogin(a.login, username));
  if (isReviewRequested || isAssignee) return true;

  // Only the newest events matter for the comparison below, so the query fetches the tail of each list
  const events: { login?: string; at: string }[] = [
    { login: node.author?.login, at: node.createdAt },
    ...nodesOf(node.reviews).map((r) => ({ login: r.author?.login, at: r.submittedAt || node.createdAt })),
    ...nodesOf(node.comments).map((c) => ({ login: c.author?.login, at: c.createdAt })),
    ...nodesOf(node.commits).map(({ commit }) => ({
      login: commit?.author?.user?.login || commit?.committer?.user?.login,
      at: commit?.committedDate || node.createdAt,
    })),
  ];

  let latestUserActionTime = 0;
  let latestOtherActionTime = 0;
  for (const event of events) {
    const time = new Date(event.at).getTime();
    if (sameLogin(event.login, username)) {
      latestUserActionTime = Math.max(latestUserActionTime, time);
    } else {
      latestOtherActionTime = Math.max(latestOtherActionTime, time);
    }
  }

  // Fresh when the user never interacted, or someone else acted after them
  const hasFreshActivity = latestUserActionTime === 0 || latestOtherActionTime > latestUserActionTime;
  const isStale = Math.max(latestUserActionTime, latestOtherActionTime) < Date.now() - STALE_AFTER_MS;
  return hasFreshActivity && !isStale;
}

function mapPullRequest(node: any): PullRequest {
  const owner = node.repository.owner.login;
  const repo = node.repository.name;
  return {
    id: `${owner}/${repo}/${node.number}`,
    prNumber: node.number,
    repositoryId: `${owner}/${repo}`,
    repoName: repo,
    repoOwner: owner,
    title: node.title,
    author: actorLogin(node.author),
    authorAvatarUrl: node.author?.avatarUrl || undefined,
    requestedDate: node.createdAt,
    labels: nodesOf(node.labels).map((l) => l.name),
    ciStatus: mapCiStatus(nodesOf(node.headCommit)[0]?.commit?.statusCheckRollup),
    mergeConflictStatus: mapMergeable(node.mergeable),
    dcoStatus: 'pending',
    lastUpdated: node.updatedAt,
    aiStatus: 'pending',
    reviewStatus: 'pending',
    branchName: node.headRefName,
    targetBranch: node.baseRefName,
    description: node.body || '',
    assignees: nodesOf(node.assignees).map((a) => a.login),
  };
}

/**
 * Octokit waits for a rate limit to end, up to an hour, and then sends the request once more.
 * Requests marked `failFast` report the limit at once, so an action never hangs.
 */
export const waitsForRateLimit = (request: { failFast?: boolean; retryCount?: number }): boolean =>
  !request.failFast && request.retryCount === 0;

function createClient(token: string): Octokit {
  const onLimit = (_retryAfter: number, options: any, octokit: any): boolean => {
    octokit.log.warn(`GitHub rate limit reached for ${options.method} ${options.url}`);
    return waitsForRateLimit(options.request);
  };
  return new Octokit({
    auth: token,
    log: createSafeLog(token),
    throttle: { onRateLimit: onLimit, onSecondaryRateLimit: onLimit },
  });
}

export class GitHubService {
  private octokit: Octokit | null = null;
  private token: string;

  constructor(token: string, octokit?: Octokit) {
    this.token = token;
    if (octokit) {
      this.octokit = octokit;
    } else if (token) {
      this.octokit = createClient(token);
    }
  }

  /** For the feature modules in this package, which take a client instead of extending this class. */
  get client(): Octokit {
    return this.getOctokit();
  }

  private getOctokit(): Octokit {
    if (!this.octokit) {
      throw new Error('Octokit not initialized. Token is missing.');
    }
    return this.octokit;
  }

  /**
   * Fetches open PRs that involve the user, plus every open PR on repositories the user owns.
   * Throws instead of returning a partial list when a search fails, so callers can keep their cache.
   */
  async fetchAssignedReviews(): Promise<PullRequest[]> {
    const octokit = this.getOctokit();
    const { viewer } = await octokit.graphql<{ viewer: { login: string } }>('query CabinViewer { viewer { login } }');
    const username = viewer.login;

    const searches = await Promise.all([
      this.searchPullRequests(`is:pr state:open archived:false involves:${username} -author:${username}`),
      this.searchPullRequests(`is:pr state:open archived:false user:${username} -author:${username}`),
    ]);

    const nodes = searches.flatMap((search) => search.nodes);
    const errors = searches.flatMap((search) => search.errors);
    if (errors.length > 0) {
      if (nodes.length === 0) {
        throw new Error(`GitHub returned no usable pull requests: ${errors[0]}`);
      }
      console.warn(`[GitHub] Sync finished with ${errors.length} partial error(s): ${errors[0]}`);
    }

    const prs = new Map<string, PullRequest>();
    for (const node of nodes) {
      if (!belongsInQueue(node, username)) continue;
      const pr = mapPullRequest(node);
      prs.set(pr.id, pr);
    }
    return [...prs.values()];
  }

  private async searchPullRequests(searchQuery: string): Promise<{ nodes: any[]; errors: string[] }> {
    const nodes: any[] = [];
    const errors: string[] = [];
    let cursor: string | null = null;

    // GitHub search stops at 1000 results
    do {
      const { data, errors: pageErrors } = await graphqlKeepingPartialData(
        this.getOctokit(),
        SEARCH_QUERY,
        { searchQuery, first: SEARCH_PAGE_SIZE, cursor },
        (partial) => !!partial?.search?.nodes
      );
      errors.push(...pageErrors.map((e) => redactSecrets(e.message, this.token)));
      nodes.push(...nodesOf(data.search).filter((node) => node.number && node.repository?.owner));
      const pageInfo: any = data.search.pageInfo;
      cursor = pageInfo?.hasNextPage ? pageInfo.endCursor : null;
    } while (cursor);

    return { nodes, errors };
  }

  async fetchReviewThreads(owner: string, repo: string, prNumber: number): Promise<{ isResolved: boolean }[]> {
    const octokit = this.getOctokit();
    const threads: { isResolved: boolean }[] = [];
    let cursor: string | null = null;

    do {
      const response: any = await octokit.graphql(REVIEW_THREADS_QUERY, { owner, repo, prNumber, cursor });
      const connection = response.repository?.pullRequest?.reviewThreads;
      if (!connection) {
        throw new Error(`Pull request ${owner}/${repo}#${prNumber} was not found.`);
      }
      threads.push(...nodesOf(connection).map((node) => ({ isResolved: node.isResolved })));
      cursor = connection.pageInfo.hasNextPage ? connection.pageInfo.endCursor : null;
    } while (cursor);

    return threads;
  }

  async fetchPRDetails(owner: string, repo: string, prNumber: number) {
    const octokit = this.getOctokit();
    const { data } = await octokit.rest.pulls.get({
      owner,
      repo,
      pull_number: prNumber,
    });
    return data;
  }

  async fetchPRComments(owner: string, repo: string, prNumber: number) {
    const octokit = this.getOctokit();
    const pull = { owner, repo, pull_number: prNumber, per_page: PAGE_SIZE };

    const [reviewComments, issueComments, reviews] = await Promise.all([
      // Inline comments on diffs
      octokit.paginate(octokit.rest.pulls.listReviewComments, pull),
      // General PR discussion
      octokit.paginate(octokit.rest.issues.listComments, { owner, repo, issue_number: prNumber, per_page: PAGE_SIZE }),
      // Who approved or requested changes
      octokit.paginate(octokit.rest.pulls.listReviews, pull),
    ]);

    return { reviewComments, issueComments, reviews };
  }

  async fetchPRChecks(owner: string, repo: string, sha: string) {
    const octokit = this.getOctokit();
    const ref = { owner, repo, ref: sha, per_page: PAGE_SIZE };

    const [checkRuns, { data: status }] = await Promise.all([
      // Detailed check runs
      octokit.paginate(octokit.rest.checks.listForRef, ref),
      // Commit statuses. The combined status is one object per page, so its lists are merged by hand.
      octokit.rest.repos.getCombinedStatusForRef(ref),
    ]);
    const statuses = [...status.statuses];
    for (let page = 2; statuses.length < status.total_count; page++) {
      const { data: next } = await octokit.rest.repos.getCombinedStatusForRef({ ...ref, page });
      if (next.statuses.length === 0) break;
      statuses.push(...next.statuses);
    }

    return {
      checks: { total_count: checkRuns.length, check_runs: checkRuns },
      status: { ...status, statuses },
    };
  }

  async fetchPRCommits(owner: string, repo: string, prNumber: number) {
    const octokit = this.getOctokit();
    return await octokit.paginate(octokit.rest.pulls.listCommits, {
      owner,
      repo,
      pull_number: prNumber,
      per_page: PAGE_SIZE,
    });
  }

  /** With `inline`, the comments are tied to the reviewed commit and refused when the pull request moved on. */
  async submitReview(
    owner: string,
    repo: string,
    prNumber: number,
    event: ReviewEvent,
    body: string,
    inline?: InlineReview
  ): Promise<void> {
    await submitReview(this.getOctokit(), { owner, repo, number: prNumber }, event, body, inline);
  }

  async addLabels(owner: string, repo: string, prNumber: number, labels: string[]): Promise<void> {
    const octokit = this.getOctokit();
    await octokit.rest.issues.addLabels({
      owner,
      repo,
      issue_number: prNumber,
      labels,
    });
  }

  async removeLabel(owner: string, repo: string, prNumber: number, labelName: string): Promise<void> {
    const octokit = this.getOctokit();
    await octokit.rest.issues.removeLabel({
      owner,
      repo,
      issue_number: prNumber,
      name: labelName,
    });
  }

  async addAssignees(owner: string, repo: string, prNumber: number, assignees: string[]): Promise<void> {
    const octokit = this.getOctokit();
    await octokit.rest.issues.addAssignees({
      owner,
      repo,
      issue_number: prNumber,
      assignees,
    });
  }

  async removeAssignees(owner: string, repo: string, prNumber: number, assignees: string[]): Promise<void> {
    const octokit = this.getOctokit();
    await octokit.rest.issues.removeAssignees({
      owner,
      repo,
      issue_number: prNumber,
      assignees,
    });
  }

  async getRepoLabels(owner: string, repo: string): Promise<string[]> {
    const octokit = this.getOctokit();
    const data = await octokit.paginate(octokit.rest.issues.listLabelsForRepo, {
      owner,
      repo,
      per_page: PAGE_SIZE,
    });
    return data.map((l: any) => l.name);
  }

  async getRepoAssignees(owner: string, repo: string): Promise<string[]> {
    const octokit = this.getOctokit();
    const data = await octokit.paginate(octokit.rest.issues.listAssignees, {
      owner,
      repo,
      per_page: PAGE_SIZE,
    });
    return data.map((u: any) => u.login);
  }
}
