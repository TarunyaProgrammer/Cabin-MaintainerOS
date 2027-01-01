import type { Octokit } from 'octokit';
import type { ItemRef } from '@cabin/shared';
import { ACTOR_FIELDS, errorMessage, nodesOf } from './common';
import { isBot } from './issue-facts';

const THREAD_COMMENTS = 30;
const OWN_COMMENTS = 100;

const COMMENTS = `comments(last: ${THREAD_COMMENTS}) { nodes { body createdAt author { ${ACTOR_FIELDS} } } }`;
const THREAD_QUERY = `
  query CabinThread($owner: String!, $repo: String!, $number: Int!) {
    viewer { login }
    repository(owner: $owner, name: $repo) {
      item: issueOrPullRequest(number: $number) {
        ... on Issue { title body author { ${ACTOR_FIELDS} } ${COMMENTS} }
        ... on PullRequest {
          title body author { ${ACTOR_FIELDS} } ${COMMENTS}
          reviews(last: ${THREAD_COMMENTS}) { nodes { body createdAt author { ${ACTOR_FIELDS} } } }
        }
      }
    }
  }
`;

const OWN_COMMENTS_QUERY = `
  query CabinOwnComments($count: Int!) {
    viewer {
      login
      issueComments(last: $count) { nodes { body createdAt repository { isPrivate } } }
      contributionsCollection {
        pullRequestReviewContributions(last: $count) {
          nodes { pullRequestReview { body createdAt repository { isPrivate } } }
        }
      }
    }
  }
`;

export interface ThreadComment {
  login: string;
  isBot: boolean;
  body: string;
  createdAt: string;
}

export interface Thread {
  /** The user. */
  viewer: string;
  title: string;
  /** What the author wrote first, followed by the last comments, oldest first. */
  comments: ThreadComment[];
}

const toComment = (node: any): ThreadComment => ({
  login: node.author?.login ?? 'ghost',
  isBot: !node.author || isBot(node.author),
  body: node.body ?? '',
  createdAt: node.createdAt ?? '',
});

/** The conversation of an issue or a pull request. */
export async function fetchThread(client: Octokit, { owner, repo, number }: ItemRef): Promise<Thread> {
  let data: any;
  try {
    data = await client.graphql(THREAD_QUERY, { owner, repo, number });
  } catch (err) {
    throw new Error(`The conversation of ${owner}/${repo}#${number} could not be read: ${errorMessage(err)}`);
  }
  const item = data.repository?.item;
  if (!item) throw new Error(`${owner}/${repo}#${number} was not found.`);
  const answers = [...nodesOf(item.comments), ...nodesOf(item.reviews)]
    .map(toComment)
    .filter((comment) => comment.body.trim())
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-THREAD_COMMENTS);
  return { viewer: data.viewer.login, title: item.title, comments: [toComment(item), ...answers] };
}

/** What the user recently wrote on public repositories, newest first. */
export async function fetchOwnComments(client: Octokit): Promise<string[]> {
  const { viewer } = await client.graphql<any>(OWN_COMMENTS_QUERY, { count: OWN_COMMENTS });
  const reviews = nodesOf(viewer.contributionsCollection?.pullRequestReviewContributions).map(
    (node) => node.pullRequestReview
  );
  return [...nodesOf(viewer.issueComments), ...reviews]
    .filter((node) => node?.body && node.repository?.isPrivate === false)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((node) => node.body);
}
