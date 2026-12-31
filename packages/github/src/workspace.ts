import type { Octokit } from 'octokit';
import type { PullHistoryItem, RepoOverview, SyncWarning, WorkspaceOverview } from '@cabin/shared';
import { ACTOR_FIELDS, actorLogin, graphqlKeepingPartialData, nodesOf, PartialError, sameLogin } from './common';

const DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_DAYS = 365;
const PAGE_SIZE = 100;
const SEARCH_LIMIT = 1000; // GitHub search never returns more, so larger results are split by date
const MAX_SEARCH_REQUESTS = 60;
const GITHUB_LAUNCH = Date.UTC(2008, 0, 1);

const REPOSITORIES_QUERY = `
  query CabinWorkspaceRepositories($first: Int!, $cursor: String) {
    viewer {
      login
      name
      avatarUrl
      repositories(
        first: $first
        after: $cursor
        affiliations: OWNER
        ownerAffiliations: OWNER
        isArchived: false
        orderBy: { field: PUSHED_AT, direction: DESC }
      ) {
        pageInfo { hasNextPage endCursor }
        nodes {
          name
          owner { login }
          description
          url
          isPrivate
          isFork
          primaryLanguage { name }
          stargazerCount
          forkCount
          createdAt
          pushedAt
          openIssues: issues(states: OPEN) { totalCount }
          closedIssues: issues(states: CLOSED) { totalCount }
          openPullRequests: pullRequests(states: OPEN) { totalCount }
        }
      }
    }
  }
`;

const HISTORY_QUERY = `
  query CabinPullHistory($searchQuery: String!, $first: Int!, $cursor: String) {
    search(query: $searchQuery, type: ISSUE, first: $first, after: $cursor) {
      issueCount
      pageInfo { hasNextPage endCursor }
      nodes {
        ... on PullRequest {
          number
          title
          url
          createdAt
          closedAt
          mergedAt
          author { ${ACTOR_FIELDS} }
          repository { name owner { login } }
        }
      }
    }
  }
`;

type Warn = (repository: string, message: string) => void;

function mapRepository(node: any): RepoOverview {
  return {
    owner: node.owner.login,
    repo: node.name,
    description: node.description || '',
    url: node.url,
    isPrivate: node.isPrivate,
    isFork: node.isFork,
    language: node.primaryLanguage?.name ?? null,
    stars: node.stargazerCount,
    forks: node.forkCount,
    openIssues: node.openIssues?.totalCount ?? 0,
    closedIssues: node.closedIssues?.totalCount ?? 0,
    openPullRequests: node.openPullRequests?.totalCount ?? 0,
    pushedAt: node.pushedAt || node.createdAt, // Never pushed to: still empty
  };
}

function mapPull(node: any): PullHistoryItem {
  return {
    owner: node.repository.owner.login,
    repo: node.repository.name,
    number: node.number,
    title: node.title,
    url: node.url,
    author: actorLogin(node.author),
    authorAvatarUrl: node.author?.avatarUrl || undefined,
    authorIsBot: node.author?.__typename === 'Bot',
    createdAt: node.createdAt,
    closedAt: node.closedAt ?? null,
    mergedAt: node.mergedAt ?? null,
  };
}

function repositoryOf({ path }: PartialError, nodes: any[], fallback: string): string {
  const position = path.indexOf('nodes');
  const node = position < 0 ? null : nodes[path[position + 1] as number];
  const repository = node?.repository ?? node;
  return repository?.owner?.login && repository.name ? `${repository.owner.login}/${repository.name}` : fallback;
}

async function fetchRepositories(client: Octokit, warn: Warn) {
  const repositories: RepoOverview[] = [];
  let viewer: any;
  let cursor: string | null = null;
  do {
    const { data, errors } = await graphqlKeepingPartialData(
      client,
      REPOSITORIES_QUERY,
      { first: PAGE_SIZE, cursor },
      (partial) => !!partial?.viewer?.repositories?.nodes
    );
    viewer = data.viewer;
    const { nodes, pageInfo } = viewer.repositories;
    errors.forEach((error) => warn(repositoryOf(error, nodes, `${viewer.login}/*`), error.message));
    repositories.push(
      ...nodesOf(viewer.repositories)
        .filter((node) => sameLogin(node.owner?.login, viewer.login))
        .map(mapRepository)
    );
    cursor = pageInfo?.hasNextPage ? pageInfo.endCursor : null;
  } while (cursor);
  return {
    viewer: { login: viewer.login as string, name: (viewer.name || null) as string | null, avatarUrl: viewer.avatarUrl as string },
    repositories,
  };
}

const searchTime = (time: number) => new Date(time).toISOString().replace(/\.\d+Z$/, 'Z');

async function fetchHistory(client: Octokit, login: string, now: Date, warn: Warn) {
  const pulls = new Map<string, PullHistoryItem>();
  let truncated = false;
  let requests = 0;

  /** Reads one date range, in halves when it holds more than a search can return. */
  const readRange = async (qualifiers: string, field: 'created' | 'closed', from: number, to: number): Promise<void> => {
    const searchQuery = `is:pr archived:false user:${login} ${qualifiers} ${field}:${searchTime(from)}..${searchTime(to)}`;
    let cursor: string | null = null;
    do {
      if (requests >= MAX_SEARCH_REQUESTS) {
        truncated = true;
        return;
      }
      requests++;
      const { data, errors } = await graphqlKeepingPartialData(
        client,
        HISTORY_QUERY,
        { searchQuery, first: PAGE_SIZE, cursor },
        (partial) => !!partial?.search?.nodes
      );
      const { search } = data;
      if (!cursor && search.issueCount > SEARCH_LIMIT) {
        if (to - from > DAY_MS) {
          const middle = Math.floor((from + to) / 2000) * 1000;
          // Newest half first, so that a cut loses the oldest entries
          await readRange(qualifiers, field, middle, to);
          await readRange(qualifiers, field, from, middle);
          return;
        }
        truncated = true;
      }
      errors.forEach((error) => warn(repositoryOf(error, search.nodes, `${login}/*`), error.message));
      for (const node of nodesOf(search)) {
        if (!node.number || !sameLogin(node.repository?.owner?.login, login)) continue;
        pulls.set(`${node.repository.name}#${node.number}`, mapPull(node));
      }
      cursor = search.pageInfo?.hasNextPage ? search.pageInfo.endCursor : null;
    } while (cursor);
  };

  const since = now.getTime() - HISTORY_DAYS * DAY_MS;
  const until = now.getTime() + DAY_MS; // The local clock may be behind GitHub's
  await readRange('is:open', 'created', GITHUB_LAUNCH, since);
  await readRange('', 'created', since, until);
  await readRange(`created:<${searchTime(since)}`, 'closed', since, until);

  return {
    pulls: [...pulls.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    truncated,
  };
}

/**
 * The non-archived repositories the viewer owns, and their pull requests that are open or were
 * created or closed in the last 365 days. Unreadable entries become warnings.
 */
export async function fetchWorkspace(client: Octokit, now: Date): Promise<WorkspaceOverview> {
  const warnings = new Map<string, SyncWarning>();
  const warn: Warn = (repository, message) => warnings.set(`${repository} ${message}`, { repository, message });

  const { viewer, repositories } = await fetchRepositories(client, warn);
  const { pulls, truncated } = await fetchHistory(client, viewer.login, now, warn);
  if (repositories.length === 0 && pulls.length === 0 && warnings.size > 0) {
    throw new Error(`GitHub returned no usable repositories: ${[...warnings.values()][0].message}`);
  }

  return {
    viewer,
    repositories,
    pullHistory: pulls,
    historyTruncated: truncated,
    fetchedAt: now.toISOString(),
    warnings: [...warnings.values()],
  };
}
