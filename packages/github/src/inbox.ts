import type { Octokit } from 'octokit';
import type { CheckStatus, InboxItem, InboxSnapshot, NextAction, RepoRef, SyncWarning } from '@cabin/shared';
import {
  ACTOR_FIELDS,
  actorLogin,
  errorMessage,
  graphqlKeepingPartialData,
  mapCiStatus,
  mapLimit,
  nodesOf,
  PartialError,
  sameLogin,
} from './common';

const SEARCH_PAGE_SIZE = 25; // Larger pages of these nested nodes risk GitHub query timeouts
const SEARCH_LIMIT = 1000; // GitHub search never returns more
const RUNS_PAGE_SIZE = 100;
const MAX_RUN_PAGES = 10;
const RUN_LOOKUP_CONCURRENCY = 4;
const MAX_LISTED_FILES = 3;

/** Bots that only update dependencies. Any GitHub App can open a pull request, so "is a bot" is no proof of trust. */
const DEPENDENCY_BOTS = ['dependabot[bot]', 'renovate[bot]'];

/** The checks of the newest commit. The alias is read by headCiStatus. */
export const HEAD_CHECKS_FIELDS = `
  headCommit: commits(last: 1) {
    nodes {
      commit {
        oid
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
`;

/** Review state, read by summarizeReviews. */
export const REVIEW_FIELDS = `
  reviewDecision
  latestOpinionatedReviews(first: 50, writersOnly: true) { nodes { state submittedAt commit { oid } } }
`;

const INBOX_QUERY = `
  query CabinInbox($searchQuery: String!, $first: Int!, $cursor: String) {
    search(query: $searchQuery, type: ISSUE, first: $first, after: $cursor) {
      issueCount
      pageInfo { hasNextPage endCursor }
      nodes {
        ... on PullRequest {
          number
          title
          url
          state
          isDraft
          createdAt
          updatedAt
          additions
          deletions
          changedFiles
          mergeable
          authorAssociation
          headRefOid
          baseRefName
          author { ${ACTOR_FIELDS} }
          repository { name owner { login } }
          labels(first: 50) { nodes { name } }
          assignees(first: 50) { nodes { login } }
          files(first: 100) { nodes { path } }
          closingIssuesReferences(first: 20) { nodes { number } }
          ${REVIEW_FIELDS}
          ${HEAD_CHECKS_FIELDS}
        }
      }
    }
  }
`;

const SENSITIVE_PATHS: RegExp[] = [
  /^\.(github|husky|circleci|devcontainer)\//,
  /(^|\/)scripts\//,
  // Manifests and lockfiles: they decide what an install downloads and runs
  /(^|\/)(package\.json|npm-shrinkwrap\.json|package-lock\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|bun\.lockb?)$/,
  /(^|\/)(cargo\.toml|build\.rs|go\.(mod|sum)|gemfile|podfile|pyproject\.toml|setup\.(py|cfg)|requirements[^/]*\.txt)$/,
  /(^|\/)(package\.swift|package\.resolved)$/,
  /\.(lock|gradle|gradle\.kts|pbxproj|xcconfig|xcscheme|podspec)$/,
  // Build and tool configuration that runs as code
  /\.config\.[cm]?[jt]s$/,
  /(^|\/)(\.?justfile|(gnu)?makefile|rakefile|dockerfile[^/]*|[^/]+\.dockerfile|(docker-)?compose[^/]*\.ya?ml)$/,
  /(^|\/)(\.?lefthook[^/]*\.(ya?ml|toml|json)|\.pre-commit-config\.yaml|action\.ya?ml|\.gitlab-ci\.yml)$/,
  /(^|\/)(\.npmrc|\.yarnrc(\.yml)?|\.pnpmfile\.c?js|\.gitattributes|\.gitmodules|codeowners)$/,
  /\.(sh|bash|zsh|ps1|bat|cmd)$/,
];

export function isSensitiveFile(path: string): boolean {
  const normalized = path.toLowerCase();
  return SENSITIVE_PATHS.some((pattern) => pattern.test(normalized));
}

export function isDependencyBot(login: string): boolean {
  return DEPENDENCY_BOTS.includes(login.toLowerCase());
}

/** Check result of the head commit. Checks that belong to an older commit count as pending. */
export function headCiStatus(pull: any): CheckStatus {
  const commit = nodesOf(pull.headCommit)[0]?.commit;
  if (!commit) return 'unknown';
  return commit.oid === pull.headRefOid ? mapCiStatus(commit.statusCheckRollup) : 'pending';
}

export function mapMergeability(mergeable?: string | null): InboxItem['mergeable'] {
  if (mergeable === 'MERGEABLE') return 'mergeable';
  if (mergeable === 'CONFLICTING') return 'conflicting';
  return 'unknown';
}

export interface AwaitingRun {
  id: number;
  headSha: string;
}

/** Workflow runs that GitHub holds until a maintainer approves them. They are absent from statusCheckRollup. */
export async function listRunsAwaitingApproval(
  client: Octokit,
  { owner, repo }: RepoRef,
  headSha?: string
): Promise<AwaitingRun[]> {
  const runs = new Map<number, AwaitingRun>();
  for (let page = 1; page <= MAX_RUN_PAGES; page++) {
    const { data } = await client.request('GET /repos/{owner}/{repo}/actions/runs', {
      owner,
      repo,
      status: 'action_required',
      per_page: RUNS_PAGE_SIZE,
      page,
      ...(headSha ? { head_sha: headSha } : {}),
    });
    for (const run of data.workflow_runs) {
      if (!headSha || run.head_sha === headSha) runs.set(run.id, { id: run.id, headSha: run.head_sha });
    }
    if (data.workflow_runs.length < RUNS_PAGE_SIZE) break;
  }
  return [...runs.values()];
}

export type NextActionInput = Pick<
  InboxItem,
  | 'author'
  | 'isDraft'
  | 'baseRef'
  | 'ciStatus'
  | 'mergeable'
  | 'reviewDecision'
  | 'sensitiveFiles'
  | 'filesTruncated'
  | 'isFirstTimeContributor'
> & {
  runsAwaitingApproval: number[];
  isOwnPullRequest: boolean;
  /** Commits arrived after the newest review that decided reviewDecision. */
  pushedSinceReview: boolean;
};

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

export function decideNextAction(item: NextActionInput): { action: NextAction; reason: string } {
  const truncated = item.filesTruncated ? ' The file list is incomplete, so check all changed files on GitHub.' : '';

  if (item.isDraft) {
    return { action: 'draft', reason: 'Still a draft.' };
  }

  if (item.runsAwaitingApproval.length > 0) {
    const count = item.runsAwaitingApproval.length;
    const listed = item.sensitiveFiles.slice(0, MAX_LISTED_FILES).join(', ');
    const more = item.sensitiveFiles.length - MAX_LISTED_FILES;
    const files = listed
      ? ` Read ${listed}${more > 0 ? ` and ${more} more` : ''} first: these files can change what CI runs.`
      : '';
    return {
      action: 'approve_ci',
      reason: `${plural(count, 'workflow run')} ${count === 1 ? 'needs' : 'need'} your approval to start.${files}${truncated}`,
    };
  }

  const who = item.isOwnPullRequest ? 'you' : item.author;

  if (item.mergeable === 'conflicting') {
    return { action: 'waiting_on_contributor', reason: `Conflicts with ${item.baseRef}. Waiting for ${who} to resolve them.` };
  }

  if (item.reviewDecision === 'changes_requested') {
    if (!item.pushedSinceReview) {
      return { action: 'waiting_on_contributor', reason: `Changes were requested. Waiting for ${who} to push an update.` };
    }
    const ci =
      item.ciStatus === 'failed' ? ' CI is failing.' : item.ciStatus === 'pending' ? ' CI is still running.' : '';
    return { action: 'review', reason: `New commits arrived after changes were requested.${ci}${truncated}` };
  }

  if (item.ciStatus === 'failed') {
    return { action: 'waiting_on_contributor', reason: `CI failed. Waiting for ${who} to fix it.` };
  }
  if (item.ciStatus === 'pending') {
    return { action: 'waiting_on_ci', reason: 'CI has not finished yet.' };
  }

  const passed = item.ciStatus === 'passed';
  const needsReview =
    item.reviewDecision === 'review_required' ? ' The branch rules still ask for an approving review.' : '';
  const checks = passed ? 'CI passed' : 'no check results';
  if (item.mergeable === 'mergeable') {
    if (item.reviewDecision === 'approved' && !item.pushedSinceReview) {
      return { action: 'merge', reason: `Approved, ${checks}, no conflicts.${truncated}` };
    }
    if (passed && isDependencyBot(item.author)) {
      return { action: 'merge', reason: `Dependency update: CI passed and there are no conflicts.${needsReview}${truncated}` };
    }
    if (passed && item.isOwnPullRequest) {
      return { action: 'merge', reason: `Your own pull request: CI passed and there are no conflicts.${needsReview}${truncated}` };
    }
  }

  let reason = 'Ready for your review';
  if (item.reviewDecision === 'approved') {
    reason = item.pushedSinceReview
      ? 'New commits arrived after the approval'
      : 'Approved, but GitHub has not confirmed yet that it can be merged';
  } else if (item.isOwnPullRequest) {
    reason = 'Your own pull request, check it before merging';
  } else if (item.isFirstTimeContributor) {
    reason = `Ready for your review, ${item.author} is a first-time contributor`;
  }
  return { action: 'review', reason: `${reason}. ${checks[0].toUpperCase()}${checks.slice(1)}.${truncated}` };
}

/**
 * GitHub leaves reviewDecision empty where reviews are not required, so the reviews themselves
 * decide then. Commits are compared by SHA, since commit dates are set by the contributor.
 */
export function summarizeReviews(node: any): { decision: InboxItem['reviewDecision']; pushedSinceReview: boolean } {
  const reviews = nodesOf(node.latestOpinionatedReviews).sort(
    (a, b) => Date.parse(b.submittedAt || '') - Date.parse(a.submittedAt || '')
  );
  const newest = (state: string) => reviews.find((review) => review.state === state);
  const pushedSince = (review: any) => !!review && review.commit?.oid !== node.headRefOid;

  const changesRequest = newest('CHANGES_REQUESTED');
  if (node.reviewDecision === 'CHANGES_REQUESTED' || (!node.reviewDecision && changesRequest)) {
    return { decision: 'changes_requested', pushedSinceReview: pushedSince(changesRequest) };
  }
  const approval = newest('APPROVED');
  if (node.reviewDecision === 'APPROVED' || (!node.reviewDecision && approval)) {
    return { decision: 'approved', pushedSinceReview: pushedSince(approval) };
  }
  return {
    decision: node.reviewDecision === 'REVIEW_REQUIRED' ? 'review_required' : 'none',
    pushedSinceReview: false,
  };
}

function mapInboxItem(node: any, viewer: string, runsAwaitingApproval: number[]): InboxItem {
  const author = actorLogin(node.author);
  const files = nodesOf(node.files).map((file) => file.path);
  const reviews = summarizeReviews(node);
  const checks = headCiStatus(node);

  const item = {
    owner: node.repository.owner.login,
    repo: node.repository.name,
    number: node.number,
    title: node.title,
    url: node.url,
    author,
    authorAvatarUrl: node.author?.avatarUrl || undefined,
    authorIsBot: node.author?.__typename === 'Bot',
    isFirstTimeContributor: ['FIRST_TIME_CONTRIBUTOR', 'FIRST_TIMER'].includes(node.authorAssociation),
    isDraft: node.isDraft,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    labels: nodesOf(node.labels).map((label) => label.name),
    assignees: nodesOf(node.assignees).map((assignee) => assignee.login),
    additions: node.additions,
    deletions: node.deletions,
    changedFileCount: node.changedFiles,
    files,
    filesTruncated: node.changedFiles > files.length,
    sensitiveFiles: files.filter(isSensitiveFile),
    headSha: node.headRefOid,
    baseRef: node.baseRefName,
    // Held runs report nothing, so the other checks alone must not look like a pass
    ciStatus: runsAwaitingApproval.length > 0 && checks !== 'failed' ? ('pending' as const) : checks,
    runsAwaitingApproval,
    mergeable: mapMergeability(node.mergeable),
    reviewDecision: reviews.decision,
    closingIssues: nodesOf(node.closingIssuesReferences).map((issue) => issue.number),
  };

  const { action, reason } = decideNextAction({
    ...item,
    isOwnPullRequest: sameLogin(node.author?.login, viewer),
    pushedSinceReview: reviews.pushedSinceReview,
  });
  return { ...item, nextAction: action, nextActionReason: reason };
}

function repositoryOf(error: PartialError, pageNodes: any[], fallback: string): string {
  const repository = error.path[1] === 'nodes' ? pageNodes[error.path[2] as number]?.repository : null;
  return repository?.owner ? `${repository.owner.login}/${repository.name}` : fallback;
}

/**
 * Every open PR on the non-archived repositories the viewer owns. Problems with single PRs or
 * repositories become warnings; it only throws when there is nothing usable.
 */
export async function fetchInbox(client: Octokit): Promise<InboxSnapshot> {
  const { viewer } = await client.graphql<{ viewer: { login: string } }>('query CabinViewer { viewer { login } }');
  const login = viewer.login;
  const nodes = new Map<string, any>();
  const warnings = new Map<string, SyncWarning>();
  const warn = (repository: string, message: string) =>
    warnings.set(`${repository} ${message}`, { repository, message });

  let cursor: string | null = null;
  do {
    const { data, errors } = await graphqlKeepingPartialData(
      client,
      INBOX_QUERY,
      { searchQuery: `is:pr is:open archived:false user:${login}`, first: SEARCH_PAGE_SIZE, cursor },
      (partial) => !!partial?.search?.nodes
    );
    const { search } = data;
    errors.forEach((error) => warn(repositoryOf(error, search.nodes, `${login}/*`), error.message));
    if (search.issueCount > SEARCH_LIMIT) {
      warn(`${login}/*`, `Only the first ${SEARCH_LIMIT} of ${search.issueCount} open pull requests can be shown.`);
    }
    for (const node of nodesOf(search)) {
      // The search index lags behind, the state of the PR itself does not
      if (!node.number || node.state !== 'OPEN' || !sameLogin(node.repository?.owner?.login, login)) continue;
      nodes.set(`${node.repository.name}#${node.number}`, node);
    }
    cursor = search.pageInfo?.hasNextPage ? search.pageInfo.endCursor : null;
  } while (cursor);

  if (nodes.size === 0 && warnings.size > 0) {
    throw new Error(`GitHub returned no usable pull requests: ${[...warnings.values()][0].message}`);
  }

  const openNodes = [...nodes.values()];
  const repositories = new Set<string>(
    openNodes
      .filter((node) => !node.isDraft && !sameLogin(node.author?.login, login))
      .map((node) => node.repository.name)
  );
  const awaitingRuns = new Map<string, AwaitingRun[]>();
  await mapLimit([...repositories], RUN_LOOKUP_CONCURRENCY, async (repo) => {
    try {
      awaitingRuns.set(repo, await listRunsAwaitingApproval(client, { owner: login, repo }));
    } catch (err) {
      warn(`${login}/${repo}`, `Could not check for workflow runs that need approval: ${errorMessage(err)}`);
    }
  });

  const items = openNodes.map((node) => {
    const runs = (awaitingRuns.get(node.repository.name) || []).filter((run) => run.headSha === node.headRefOid);
    return mapInboxItem(
      node,
      login,
      runs.map((run) => run.id)
    );
  });
  return { items, fetchedAt: new Date().toISOString(), warnings: [...warnings.values()] };
}
