import type { Octokit } from 'octokit';
import type { ItemRef } from '@cabin/shared';
import { ACTOR_FIELDS, errorMessage, graphqlKeepingPartialData, mapLimit, nodesOf } from './common';
import { isBot } from './issue-facts';
import { fetchPullDiff, FileChange, parseDiff } from './pull-diff';
import { readTextFile } from './repository-files';

export const MAX_FILE_BYTES = 60 * 1024;
const MAX_CONTEXT_BYTES = 200 * 1024;
const MAX_FILES = 25;
const MAX_PATHS = 1500;
const MAX_CONTRIBUTING_BYTES = 6 * 1024;
const MAX_COMMENTS = 30;
const MAX_COMMENT_CHARS = 600;
const FILE_CONCURRENCY = 6;

const LOCKFILE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|bun\.lockb?|go\.sum|[^/]+\.lock)$/i;
const GENERATED = /(?:^|\/)(?:node_modules|dist|build|out|vendor|coverage|\.next|__snapshots__|generated)\/|\.(?:min\.(?:js|css)|map|snap|pb\.go|g\.dart)$/i;
const BINARY =
  /\.(?:png|jpe?g|gif|webp|avif|ico|icns|bmp|pdf|zip|gz|tgz|7z|jar|woff2?|ttf|otf|eot|mp[34]|mov|wav|webm|exe|dll|so|dylib|wasm|sqlite|db)$/i;

export interface ContextFile {
  path: string;
  text: string;
}

/** Everything a review can know about a pull request at one commit. Parts that could not be read are empty. */
export interface ReviewContext {
  headSha: string;
  diff: string;
  /** True when GitHub withheld part of the changes. */
  incomplete: boolean;
  changes: FileChange[];
  title: string;
  body: string;
  /** Login to address. Null for bots, deleted accounts and when unknown. */
  author: string | null;
  issues: { number: number; title: string; body: string }[];
  /** Changed files at the head commit, those with the most changes first. */
  files: ContextFile[];
  /** Earlier comments, oldest first. */
  discussion: string[];
  failedChecks: string[];
  contributing: string;
  /** Files of the repository, near the changed ones first. */
  paths: string[];
  /** Plain notes about what is missing here. */
  leftOut: string[];
  /** Reads more files at the head commit. Paths that are not in the repository are ignored. */
  readFiles(paths: string[]): Promise<ContextFile[]>;
}

interface TreeEntry {
  path: string;
  sha: string;
  size: number;
}

const contributingAt = (path: string) => `file(path: "${path}") { object { ... on Blob { text } } }`;
const ABOUT_QUERY = `
  query CabinReviewAbout($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        title
        body
        author { ${ACTOR_FIELDS} }
        closingIssuesReferences(first: 5) { nodes { number title body } }
        comments(last: ${MAX_COMMENTS}) { nodes { body createdAt author { login } } }
        reviews(last: ${MAX_COMMENTS}) { nodes { body createdAt state author { login } } }
        reviewThreads(last: ${MAX_COMMENTS}) {
          nodes { isResolved path line comments(last: 3) { nodes { body createdAt author { login } } } }
        }
        baseRef {
          target {
            ... on Commit {
              root: ${contributingAt('CONTRIBUTING.md')}
              github: ${contributingAt('.github/CONTRIBUTING.md')}
              docs: ${contributingAt('docs/CONTRIBUTING.md')}
            }
          }
        }
      }
    }
  }
`;

const CHECKS_QUERY = `
  query CabinFailedChecks($owner: String!, $repo: String!, $sha: GitObjectID!) {
    repository(owner: $owner, name: $repo) {
      object(oid: $sha) {
        ... on Commit {
          statusCheckRollup {
            contexts(first: 100) {
              nodes {
                __typename
                ... on CheckRun { name conclusion }
                ... on StatusContext { context state }
              }
            }
          }
        }
      }
    }
  }
`;

const FAILED = ['FAILURE', 'ERROR', 'TIMED_OUT', 'STARTUP_FAILURE'];

const isReadable = (path: string) => !LOCKFILE.test(path) && !GENERATED.test(path) && !BINARY.test(path);

function shorten(text: string, maxChars: number): string {
  const line = text.replace(/<!--[\s\S]*?-->/g, '').trim().replace(/\s+/g, ' ');
  return line.length > maxChars ? `${line.slice(0, maxChars)}...` : line;
}

function readDiscussion(pull: any): string[] {
  const entry = (node: any, where: string) => ({
    at: node.createdAt ?? '',
    body: shorten(node.body ?? '', MAX_COMMENT_CHARS),
    line: `${node.author?.login ?? 'ghost'}${where}: `,
  });
  return [
    ...nodesOf(pull.comments).map((node) => entry(node, '')),
    ...nodesOf(pull.reviews).map((node) => entry(node, ` (review, ${String(node.state).toLowerCase()})`)),
    ...nodesOf(pull.reviewThreads).flatMap((thread) =>
      nodesOf(thread.comments).map((node) =>
        entry(node, ` (on ${thread.path}:${thread.line ?? '?'}, ${thread.isResolved ? 'resolved' : 'open'})`)
      )
    ),
  ]
    .filter(({ body }) => body)
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(-MAX_COMMENTS)
    .map(({ line, body }) => line + body);
}

async function readAbout(client: Octokit, { owner, repo, number }: ItemRef) {
  const { data } = await graphqlKeepingPartialData(
    client,
    ABOUT_QUERY,
    { owner, repo, number },
    (partial) => !!partial?.repository?.pullRequest
  );
  const pull = data.repository.pullRequest;
  const guide = pull.baseRef?.target;
  const contributing: string = [guide?.root, guide?.github, guide?.docs].find((entry) => entry?.object?.text)?.object.text ?? '';
  return {
    title: pull.title ?? '',
    body: pull.body ?? '',
    author: pull.author && !isBot(pull.author) ? (pull.author.login as string) : null,
    issues: nodesOf(pull.closingIssuesReferences).map((issue) => ({
      number: issue.number,
      title: issue.title,
      body: issue.body ?? '',
    })),
    discussion: readDiscussion(pull),
    contributing: contributing.slice(0, MAX_CONTRIBUTING_BYTES),
  };
}

async function readFailedChecks(client: Octokit, { owner, repo }: ItemRef, sha: string): Promise<string[]> {
  const { data } = await graphqlKeepingPartialData(
    client,
    CHECKS_QUERY,
    { owner, repo, sha },
    (partial) => !!partial?.repository?.object
  );
  const names = nodesOf(data.repository?.object?.statusCheckRollup?.contexts)
    .filter((context) => FAILED.includes(context.conclusion ?? context.state))
    .map((context) => shorten(context.name ?? context.context ?? '', 100));
  return [...new Set(names)];
}

/** Regular files only: following a link could lead outside of what the pull request shows. */
async function readTree(client: Octokit, { owner, repo }: ItemRef, sha: string, signal?: AbortSignal): Promise<TreeEntry[]> {
  const { data } = await client.request('GET /repos/{owner}/{repo}/git/trees/{tree_sha}', {
    owner,
    repo,
    tree_sha: sha,
    recursive: '1',
    request: { signal },
  });
  return data.tree.flatMap(({ path, sha: blob, size, type, mode }: any) =>
    type === 'blob' && mode !== '120000' && path && blob ? [{ path, sha: blob, size: size ?? 0 }] : []
  );
}

/** Folders of changed files first, since the tool can ask for files from this list. */
function sortPaths(tree: TreeEntry[], changes: FileChange[]): string[] {
  const folders = new Set(changes.map(({ path }) => path.slice(0, path.lastIndexOf('/') + 1)));
  const rank = (path: string) => (folders.has(path.slice(0, path.lastIndexOf('/') + 1)) ? 0 : 1);
  return tree
    .map(({ path }) => path)
    .filter(isReadable)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, MAX_PATHS);
}

const changeSize = ({ lines }: FileChange) => lines.filter(({ kind }) => kind !== 'context').length;

export async function fetchReviewContext(client: Octokit, ref: ItemRef, signal?: AbortSignal): Promise<ReviewContext> {
  const leftOut: string[] = [];
  const optional = async <T>(part: string, read: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await read;
    } catch (err) {
      if (!signal?.aborted) console.warn(`[GitHub] Review without ${part}:`, errorMessage(err));
      leftOut.push(`${part} could not be read`);
      return fallback;
    }
  };

  const aboutRead = optional('the description, linked issues and discussion', readAbout(client, ref), {
    title: '',
    body: '',
    author: null,
    issues: [],
    discussion: [],
    contributing: '',
  });
  const { diff, headSha, incomplete } = await fetchPullDiff(client, ref, signal);
  const changes = parseDiff(diff);

  const [about, tree, failedChecks] = await Promise.all([
    aboutRead,
    optional<TreeEntry[]>('the list of files', readTree(client, ref, headSha, signal), []),
    optional<string[]>('the failed checks', readFailedChecks(client, ref, headSha), []),
  ]);
  const entries = new Map(tree.map((entry) => [entry.path, entry]));

  const readFile = async (path: string): Promise<ContextFile | null> => {
    const entry = entries.get(path);
    let text: string;
    if (entry) {
      const { data } = await client.request('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
        owner: ref.owner,
        repo: ref.repo,
        file_sha: entry.sha,
        headers: { accept: 'application/vnd.github.raw+json' },
        request: { signal },
      });
      const raw = data as unknown;
      text = raw instanceof ArrayBuffer ? Buffer.from(raw).toString('utf8') : String(raw);
    } else {
      text = await readTextFile(client, ref, headSha, path);
    }
    return text.includes('\0') || Buffer.byteLength(text) > MAX_FILE_BYTES ? null : { path, text };
  };

  const readAll = async (paths: string[], notes: string[]): Promise<ContextFile[]> => {
    let left = MAX_CONTEXT_BYTES;
    const wanted = paths.filter((path) => {
      const size = entries.get(path)?.size ?? 0;
      const problem = !isReadable(path) ? 'generated or binary' : size > MAX_FILE_BYTES || size > left ? 'too large' : null;
      if (problem) notes.push(`full text of ${path} (${problem})`);
      else left -= size;
      return !problem;
    });
    const read = await mapLimit(wanted, FILE_CONCURRENCY, async (path) => {
      const file = await readFile(path).catch(() => null);
      if (!file) notes.push(`full text of ${path}`);
      return file ?? [];
    });
    return read.flat();
  };

  const changed = changes.filter((change) => !change.isDeleted).sort((a, b) => changeSize(b) - changeSize(a));
  if (changed.length > MAX_FILES) leftOut.push(`full text of ${changed.length - MAX_FILES} more changed files`);
  const files = await readAll(changed.slice(0, MAX_FILES).map(({ path }) => path), leftOut);
  signal?.throwIfAborted();

  return {
    ...about,
    headSha,
    diff,
    incomplete,
    changes,
    files,
    failedChecks,
    paths: sortPaths(tree, changes),
    leftOut,
    readFiles: (paths) => readAll([...new Set(paths)].filter((path) => entries.has(path)), []),
  };
}
