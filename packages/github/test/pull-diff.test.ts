import { describe, expect, it, vi } from 'vitest';
import type { Octokit } from 'octokit';
import { fetchPullDiff } from '../src/index';

const REF = { owner: 'acme', repo: 'app', number: 7 };
const file = (filename: string, extra = {}) => ({
  filename, status: 'modified', additions: 1, deletions: 1, changes: 2, patch: '@@ -1 +1 @@\n-a\n+b', ...extra,
});

/** `heads` are the head commits returned by successive reads of the pull request. */
function clientWith(heads: string[], options: { diffError?: object; files?: any[]; changedFiles?: number } = {}) {
  const files = options.files ?? [];
  let diffs = 0;
  const request = vi.fn(async (route: string, params: any) => {
    if (route.endsWith('/files')) return { data: files.slice((params.page - 1) * 100, params.page * 100) };
    if (params.headers?.accept === 'application/vnd.github.diff') {
      if (options.diffError) throw options.diffError;
      return { data: `diff ${++diffs}` };
    }
    const sha = heads.length > 1 ? heads.shift() : heads[0];
    return { data: { head: { sha }, changed_files: options.changedFiles ?? files.length } };
  });
  return { client: { request } as unknown as Octokit, request };
}
const TOO_LARGE = Object.assign(new Error('Sorry, the diff exceeded the maximum number of lines (20000)'), { status: 406 });

describe('fetchPullDiff', () => {
  it('returns the diff with the commit it belongs to', async () => {
    const { client, request } = clientWith(['a']);
    expect(await fetchPullDiff(client, REF)).toEqual({ diff: 'diff 1', headSha: 'a', incomplete: false });
    expect(request.mock.calls[1][1].request.retries).toBe(0);
  });

  it('reads again when the head moved, and gives up when it keeps moving', async () => {
    expect(await fetchPullDiff(clientWith(['a', 'b']).client, REF)).toMatchObject({ diff: 'diff 2', headSha: 'b' });
    await expect(fetchPullDiff(clientWith(['a', 'b', 'c']).client, REF)).rejects.toThrow('#7 received new commits');
  });

  it('joins the patches of all files when the diff is too large', async () => {
    const files = [
      ...Array.from({ length: 100 }, (_, i) => file(`f${i}.ts`)),
      file('new.ts', { status: 'added' }),
      file('moved.ts', { status: 'renamed', previous_filename: 'old.ts', changes: 0, patch: undefined }),
    ];
    const result = await fetchPullDiff(clientWith(['a'], { diffError: TOO_LARGE, files }).client, REF);
    expect(result).toMatchObject({ headSha: 'a', incomplete: false });
    expect(result.diff).toContain('diff --git a/f0.ts b/f0.ts\n--- a/f0.ts\n+++ b/f0.ts\n@@ -1 +1 @@\n-a\n+b\n');
    expect(result.diff).toContain('--- /dev/null\n+++ b/new.ts');
    expect(result.diff).toContain('rename from old.ts\nrename to moved.ts');
  });

  it('names files without a patch first and reports the diff as incomplete', async () => {
    const files = [file('a.ts'), file('huge.json', { patch: undefined, additions: 90000, deletions: 0 })];
    const options = { diffError: TOO_LARGE, files, changedFiles: 5 };
    const result = await fetchPullDiff(clientWith(['a'], options).client, REF);
    expect(result.incomplete).toBe(true);
    expect(result.diff.split('\n').slice(0, 2)).toEqual([
      'huge.json (modified, +90000 -0): changes not included',
      '3 more files are not listed',
    ]);
  });

  it('passes other errors on', async () => {
    const diffError = Object.assign(new Error('Not Found'), { status: 404 });
    await expect(fetchPullDiff(clientWith(['a'], { diffError }).client, REF)).rejects.toThrow('Not Found');
  });
});
