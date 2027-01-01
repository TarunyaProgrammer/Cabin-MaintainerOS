import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Octokit } from 'octokit';
import { fetchReviewContext, parseDiff } from '../src/index';

const REF = { owner: 'acme', repo: 'app', number: 7 };
const patch = (path: string, added = 1) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,${added + 1} @@\n keep\n${'+new\n'.repeat(added)}`;
const blob = (path: string, size = 10, extra = {}) => ({ path, type: 'blob', mode: '100644', sha: `sha-${path}`, size, ...extra });

let diff: string;
let tree: any[];
let blobs: Record<string, string>;
let about: any;
let checks: any;
let request: ReturnType<typeof vi.fn>;

function load(graphql?: (query: string) => Promise<any>) {
  request = vi.fn(async (route: string, params: any) => {
    if (route.includes('/git/trees/')) return { data: { tree } };
    if (route.includes('/git/blobs/')) return { data: blobs[params.file_sha] ?? 'text' };
    if (params.headers?.accept === 'application/vnd.github.diff') return { data: diff };
    return { data: { head: { sha: 'head' }, changed_files: 1 } };
  });
  const answer = async (query: string) =>
    query.includes('CabinReviewAbout') ? { repository: { pullRequest: about } } : { repository: { object: checks } };
  return fetchReviewContext({ request, graphql: graphql ?? answer } as unknown as Octokit, REF);
}
const blobsRead = () => request.mock.calls.filter(([route]) => route.includes('/blobs/')).map(([, params]) => params.file_sha);

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  diff = patch('src/a.ts') + patch('src/b.ts', 3);
  tree = [blob('src/a.ts'), blob('src/b.ts'), blob('lib/c.ts')];
  blobs = {};
  checks = null;
  about = { title: 'T', body: null, author: { __typename: 'User', login: 'Ann' } };
});

it('collects everything at the head commit, the most changed file first', async () => {
  about = {
    ...about,
    closingIssuesReferences: { nodes: [{ number: 4, title: 'Bug', body: 'Fix it' }] },
    comments: { nodes: [{ body: 'later <!-- hidden -->', createdAt: '2026-01-02', author: null }] },
    reviews: { nodes: [{ body: '', createdAt: '2026-01-01', state: 'APPROVED', author: { login: 'bob' } }] },
    reviewThreads: { nodes: [{ isResolved: true, path: 'src/a.ts', line: 2, comments: { nodes: [{ body: 'old', createdAt: '2026-01-01', author: { login: 'bob' } }] } }] },
    baseRef: { target: { root: null, github: { object: { text: 'g'.repeat(7000) } }, docs: null } },
  };
  checks = { statusCheckRollup: { contexts: { nodes: [
    { __typename: 'CheckRun', name: 'lint', conclusion: 'FAILURE' }, { __typename: 'CheckRun', name: 'test', conclusion: 'SUCCESS' },
    { __typename: 'StatusContext', context: 'DCO', state: 'ERROR' },
  ] } } };
  const context = await load();
  expect(context).toMatchObject({
    headSha: 'head', title: 'T', body: '', author: 'Ann', issues: [{ number: 4, title: 'Bug', body: 'Fix it' }],
    discussion: ['bob (on src/a.ts:2, resolved): old', 'ghost: later'], failedChecks: ['lint', 'DCO'], leftOut: [],
    paths: ['src/a.ts', 'src/b.ts', 'lib/c.ts'],
  });
  expect(context.files.map(({ path }) => path)).toEqual(['src/b.ts', 'src/a.ts']);
  expect(context.contributing).toHaveLength(6 * 1024);
  expect(request.mock.calls.find(([route]) => route.includes('/trees/'))![1].tree_sha).toBe('head');
});

it('does not address bots or deleted accounts', async () => {
  for (const author of [{ __typename: 'Bot', login: 'renovate' }, null]) {
    about = { ...about, author };
    expect((await load()).author).toBeNull();
  }
});

it('skips files that are generated, binary or too large, and says so', async () => {
  const paths = ['package-lock.json', 'dist/x.js', 'logo.png', 'big.ts', 'nul.ts', 'ok.ts'];
  diff = paths.map((path) => patch(path)).join('');
  tree = paths.map((path) => blob(path, path === 'big.ts' ? 61 * 1024 : 10));
  blobs = { 'sha-nul.ts': 'a\0b' };
  const { files, leftOut, paths: listed } = await load();
  expect(files.map(({ path }) => path)).toEqual(['ok.ts']);
  expect(leftOut).toHaveLength(5);
  expect(blobsRead()).toEqual(['sha-nul.ts', 'sha-ok.ts']);
  expect(listed).not.toContain('logo.png');
});

it('reads only files of the repository on request, and never follows links', async () => {
  tree.push(blob('link', 5, { mode: '120000' }), { path: 'module', type: 'commit', mode: '160000', sha: 'x' });
  const context = await load();
  request.mockClear();
  const files = await context.readFiles(['lib/c.ts', 'lib/c.ts', '../secret', 'lib/../lib/c.ts', 'link', 'module', '/etc/passwd']);
  expect(files).toEqual([{ path: 'lib/c.ts', text: 'text' }]);
  expect(request).toHaveBeenCalledOnce();
});

it('goes on without the parts that fail', async () => {
  const context = await load(async () => { throw new Error('502'); });
  expect(context).toMatchObject({ author: null, issues: [], failedChecks: [] });
  expect(context.files).toHaveLength(2);
  expect(context.leftOut).toEqual(['the description, linked issues and discussion could not be read', 'the failed checks could not be read']);
});

describe('parseDiff', () => {
  it('numbers the lines of the new version', () => {
    const [change] = parseDiff('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -4,3 +4,3 @@ fn\n keep\n-old\n+new\n end\n\\ No newline at end of file\n');
    expect(change).toEqual({ path: 'x', isDeleted: false, lines: [
      { line: 4, kind: 'context', text: 'keep' }, { line: 5, kind: 'removed', text: 'old' },
      { line: 5, kind: 'added', text: 'new' }, { line: 6, kind: 'context', text: 'end' },
    ] });
  });

  it('does not take content for a header', () => {
    const changes = parseDiff('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n--- a/evil\n+++ b/evil\n-@@ -1 +9 @@\n+@@ -1 +9 @@\n' + patch('y'));
    expect(changes.map(({ path }) => path)).toEqual(['x', 'y']);
    expect(changes[0].lines.map(({ text }) => text)).toEqual(['-- a/evil', '++ b/evil', '@@ -1 +9 @@', '@@ -1 +9 @@']);
  });

  it('reads deleted files and quoted names', () => {
    const changes = parseDiff('--- a/gone\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n--- /dev/null\n+++ "b/caf\\303\\251 \\"x\\".ts"\n@@ -0,0 +1 @@\n+x\n');
    expect(changes).toMatchObject([{ path: 'gone', isDeleted: true }, { path: 'café "x".ts', isDeleted: false }]);
  });
});
