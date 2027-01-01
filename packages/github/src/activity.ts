import type { Octokit } from 'octokit';
import type { ActivityEvent, ItemRef, RepoRef, SyncWarning } from '@cabin/shared';
import { asksMaintainer } from './claim-text';
import { actorLogin, errorMessage, graphqlKeepingPartialData, mapLimit, nodesOf, sameLogin } from './common';
import { excerptOf, isBot, readPages } from './issue-facts';

const HOUR_MS = 60 * 60 * 1000;
const FIRST_LOOK_BACK_MS = 24 * HOUR_MS;
const MAX_LOOK_BACK_MS = 14 * 24 * HOUR_MS;
/** Read again each time, because GitHub may show an event a moment after it happened. */
const OVERLAP_MS = 2 * 60 * 1000;
const REPO_CONCURRENCY = 4;
const MAX_PAGES = 10;

/** The newest change per repository, so that only repositories with news are read. */
const NEWEST_QUERY = `
  query CabinNewestActivity($cursor: String) {
    viewer {
      login
      repositories(first: 50, after: $cursor, ownerAffiliations: OWNER, affiliations: OWNER, isArchived: false) {
        pageInfo { hasNextPage endCursor }
        nodes {
          name
          owner { login }
          issues(first: 1, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { updatedAt } }
          pullRequests(first: 1, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { updatedAt } }
        }
      }
    }
  }
`;

const ACTOR = '{ __typename login }';
const ITEM_FIELDS = `
  number title url body createdAt updatedAt closedAt
  author ${ACTOR}
  closing: timelineItems(last: 1, itemTypes: [CLOSED_EVENT]) { nodes { ... on ClosedEvent { url actor ${ACTOR} } } }
  comments(last: 50) { pageInfo { hasPreviousPage } nodes { id url body createdAt author ${ACTOR} } }
`;

const ISSUES_QUERY = `
  query CabinIssueActivity($owner: String!, $repo: String!, $since: DateTime!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      items: issues(first: 50, after: $cursor, filterBy: { since: $since }, orderBy: { field: UPDATED_AT, direction: DESC }) {
        pageInfo { hasNextPage endCursor }
        nodes { ${ITEM_FIELDS} }
      }
    }
  }
`;

const PULLS_QUERY = `
  query CabinPullActivity($owner: String!, $repo: String!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      items: pullRequests(first: 20, after: $cursor, orderBy: { field: UPDATED_AT, direction: DESC }) {
        pageInfo { hasNextPage endCursor }
        nodes {
          ${ITEM_FIELDS}
          mergedAt
          mergedBy ${ACTOR}
          reviews(last: 20) {
            pageInfo { hasPreviousPage }
            nodes {
              id url state body submittedAt
              author ${ACTOR}
              comments(first: 20) { pageInfo { hasNextPage } nodes { id url body } }
            }
          }
        }
      }
    }
  }
`;

export interface RepoActivity extends RepoRef {
  events: ActivityEvent[];
  /** When the user last wrote on an item, which answers everything before it. */
  answers: { ref: ItemRef; at: string }[];
  /** Where the next read starts. Null when something failed and the same time has to be read again. */
  cursor: string | null;
}

export interface Activity {
  /** Without the repositories that have no news. */
  repositories: RepoActivity[];
  /** Every owned repository GitHub listed, also those the user left out. */
  listed: RepoRef[];
  warnings: SyncWarning[];
}

export interface ActivityOptions {
  now: Date;
  isWanted(repo: RepoRef): boolean;
  /** Undefined for a repository that was never read. */
  cursorOf(repo: RepoRef): string | undefined;
}

interface Words {
  id: string;
  url: string;
  body: string;
  at: string;
  author: any;
  kind: 'new_comment' | 'review_submitted' | 'review_comment';
}

const isAfter = (iso: string | null | undefined, since: number): iso is string => !!iso && Date.parse(iso) > since;

function wordsOf(node: any): Words[] {
  const comments = nodesOf(node.comments).map(
    (comment): Words => ({ ...comment, body: comment.body ?? '', at: comment.createdAt, kind: 'new_comment' })
  );
  const reviews = nodesOf(node.reviews)
    .filter((review) => review.submittedAt)
    .flatMap(({ comments: inline, ...review }): Words[] => {
      const shared = { at: review.submittedAt, author: review.author };
      // A review without a text or a decision is only the envelope of its inline comments
      const isEnvelope = review.state === 'COMMENTED' && !review.body;
      return [
        ...(isEnvelope ? [] : [{ ...shared, id: review.id, url: review.url, body: review.body ?? '', kind: 'review_submitted' as const }]),
        // Inline comments can be written long before the review that publishes them
        ...nodesOf(inline).map((c) => ({ ...shared, id: c.id, url: c.url, body: c.body ?? '', kind: 'review_comment' as const })),
      ];
    });
  return [...comments, ...reviews];
}

/** Whether GitHub holds more of this item since then than the query returned. */
function isCutShort(node: any, since: number): boolean {
  const startsTooLate = (connection: any, dateOf: (entry: any) => string) =>
    !!connection?.pageInfo?.hasPreviousPage && nodesOf(connection).every((entry) => isAfter(dateOf(entry), since));
  return (
    startsTooLate(node.comments, (comment) => comment.createdAt) ||
    startsTooLate(node.reviews, (review) => review.submittedAt) ||
    nodesOf(node.reviews).some((review) => isAfter(review.submittedAt, since) && review.comments?.pageInfo?.hasNextPage)
  );
}

function readItem(repo: RepoRef, itemType: ActivityEvent['itemType'], node: any, since: number, viewer: string) {
  const ref: ItemRef = { ...repo, number: node.number };
  const events: ActivityEvent[] = [];
  const add = (kind: ActivityEvent['kind'], key: string, author: any, at: string, url: string, body = '', needsReply = false) => {
    if (!isAfter(at, since) || isBot(author) || sameLogin(author?.login, viewer)) return;
    // GitHub shows deleted accounts as "ghost"
    const actor = author ? actorLogin(author) : 'ghost';
    events.push({ key, kind, ref, itemType, itemTitle: node.title, actor, url, excerpt: excerptOf(body), needsReply, at });
  };

  const words = wordsOf(node);
  const answeredAt = words
    .filter(({ author }) => sameLogin(author?.login, viewer))
    .reduce<string | null>((last, { at }) => (!last || Date.parse(at) > Date.parse(last) ? at : last), null);

  for (const { kind, id, author, at, url, body } of words) {
    const isAnswered = answeredAt !== null && Date.parse(answeredAt) >= Date.parse(at);
    add(kind, id, author, at, url, body, !isAnswered && asksMaintainer(body, author?.login ?? 'ghost', viewer, node.number));
  }
  if (itemType === 'issue') add('new_issue', '', node.author, node.createdAt, node.url, node.body ?? '');
  const closing = nodesOf(node.closing)[0];
  if (node.mergedAt) {
    add('pull_request_merged', node.mergedAt, node.mergedBy, node.mergedAt, node.url);
  } else if (node.closedAt) {
    const kind = itemType === 'issue' ? 'issue_closed' : 'pull_request_closed';
    add(kind, node.closedAt, closing?.actor, node.closedAt, closing?.url ?? node.url);
  }
  return { events, answer: answeredAt && { ref, at: answeredAt } };
}

interface Items {
  nodes: any[];
  capped: boolean;
  /** Set when any part is missing. What did arrive is still good. */
  error: string | null;
}

/** Newest first, until an item that did not change since then. */
async function readItems(client: Octokit, query: string, repo: RepoRef, since: number): Promise<Items> {
  const nodes: any[] = [];
  let error: string | null = null;
  let cursor: string | null = null;
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const variables = { ...repo, cursor, ...(query === ISSUES_QUERY ? { since: new Date(since).toISOString() } : {}) };
      const { data, errors } = await graphqlKeepingPartialData(client, query, variables, (partial) => !!partial?.repository?.items);
      const items = data?.repository?.items;
      if (!items) throw new Error('GitHub returned no data.');
      error ??= errors[0]?.message ?? null;
      const arrived = nodesOf(items);
      const changed = arrived.filter((node) => isAfter(node.updatedAt, since));
      nodes.push(...changed);
      if (!items.pageInfo?.hasNextPage || changed.length < arrived.length) return { nodes, capped: false, error };
      cursor = items.pageInfo.endCursor;
    }
    return { nodes, capped: true, error };
  } catch (err) {
    return { nodes, capped: false, error: errorMessage(err) };
  }
}

/**
 * What other people did since the last read in the repositories the user owns. Bots, the user's own
 * activity and edits of old comments are left out.
 */
export async function fetchActivity(client: Octokit, { now, isWanted, cursorOf }: ActivityOptions): Promise<Activity> {
  const list = await readPages(
    client,
    NEWEST_QUERY,
    {},
    (data) => data?.viewer?.repositories,
    (node) => !!(node.name && node.owner && node.issues && node.pullRequests)
  );
  const viewer: string | undefined = list.first?.viewer?.login;
  if (!viewer) throw new Error(list.error ?? 'GitHub did not say whose token this is.');

  const warnings: SyncWarning[] = [];
  if (!list.complete) {
    warnings.push({ repository: '', message: `Some repositories could not be checked: ${list.error}` });
  }
  const repositories = list.nodes.map((node) => ({
    repo: { owner: node.owner.login, repo: node.name } as RepoRef,
    issuesAt: nodesOf(node.issues)[0]?.updatedAt as string | undefined,
    pullsAt: nodesOf(node.pullRequests)[0]?.updatedAt as string | undefined,
  }));

  const read = async ({ repo, issuesAt, pullsAt }: (typeof repositories)[number]): Promise<RepoActivity | null> => {
    const last = cursorOf(repo);
    const from = last ? Date.parse(last) : now.getTime() - FIRST_LOOK_BACK_MS;
    const since = Math.max(last ? from - OVERLAP_MS : from, now.getTime() - MAX_LOOK_BACK_MS);
    const hasNews = (at?: string) => isAfter(at, Math.max(from, since));
    const newest = Math.max(from, ...[issuesAt, pullsAt].map((at) => (at ? Date.parse(at) : 0)));
    // GitHub's own times, so a wrong clock on this computer cannot skip anything
    const cursor = new Date(Math.max(from, Math.min(newest, now.getTime() - OVERLAP_MS))).toISOString();
    const result: RepoActivity = { ...repo, events: [], answers: [], cursor };
    if (!hasNews(issuesAt) && !hasNews(pullsAt)) return last ? null : result;

    const sources = [
      { type: 'issue' as const, query: ISSUES_QUERY, wanted: hasNews(issuesAt) },
      { type: 'pull_request' as const, query: PULLS_QUERY, wanted: hasNews(pullsAt) },
    ].filter(({ wanted }) => wanted);
    let capped = false;
    for (const { type, query } of sources) {
      const items = await readItems(client, query, repo, since);
      capped ||= items.capped || items.nodes.some((node) => isCutShort(node, since));
      for (const node of items.nodes) {
        const { events, answer } = readItem(repo, type, node, since, viewer);
        result.events.push(...events);
        if (answer) result.answers.push(answer);
      }
      if (items.error && result.cursor) {
        result.cursor = null;
        warnings.push({
          repository: `${repo.owner}/${repo.repo}`,
          message: `New activity could not be read and is tried again: ${items.error}`,
        });
      }
    }
    if (capped) {
      warnings.push({
        repository: `${repo.owner}/${repo.repo}`,
        message: 'There was more activity than Cabin reads at once. Look on GitHub for the rest.',
      });
    }
    return result;
  };

  const results = await mapLimit(repositories.filter(({ repo }) => isWanted(repo)), REPO_CONCURRENCY, read);
  return {
    repositories: results.filter((result) => result !== null),
    listed: repositories.map(({ repo }) => repo),
    warnings,
  };
}
