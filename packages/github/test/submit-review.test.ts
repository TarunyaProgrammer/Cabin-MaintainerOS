import { expect, it, vi } from 'vitest';
import type { Octokit } from 'octokit';
import { submitReview } from '../src/index';

const REF = { owner: 'acme', repo: 'app', number: 7 };
const DIFF = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n one\n-old\n+new\n';
const POST = 'POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews';

function clientWith({ head = 'sha', error = null as any } = {}) {
  const request = vi.fn(async (route: string, params: any) => {
    if (route === POST && error) throw error;
    if (params.headers?.accept === 'application/vnd.github.diff') return { data: DIFF };
    return { data: { head: { sha: head }, changed_files: 1 } };
  });
  const posts = () => request.mock.calls.filter(([route]) => route === POST).map(([, params]) => params);
  return { client: { request } as unknown as Octokit, request, posts };
}

it('sends a plain review without reading anything', async () => {
  const { client, request, posts } = clientWith();
  await submitReview(client, REF, 'APPROVE', 'ok', { comments: [], headSha: 'moved' });
  expect(request).toHaveBeenCalledOnce();
  expect(posts()[0]).toMatchObject({ event: 'APPROVE', body: 'ok', request: { retries: 0, failFast: true } });
  expect(posts()[0]).not.toHaveProperty('comments');
});

it('ties comments to the commit and moves the ones GitHub would refuse into the body', async () => {
  const { client, posts } = clientWith();
  const comments = [
    { path: 'a.ts', line: 2, body: 'on the line' },
    { path: 'a.ts', line: 50, body: 'far away\n\n```suggestion\nx\n```' },
    { path: 'b.ts', line: 1, body: 'other file' },
  ];
  await submitReview(client, REF, 'COMMENT', 'body', { comments, headSha: 'sha' });
  expect(posts()).toHaveLength(1);
  expect(posts()[0]).toMatchObject({
    commit_id: 'sha',
    comments: [{ path: 'a.ts', line: 2, side: 'RIGHT', body: 'on the line' }],
    body: 'body\n\n- `a.ts:50`: far away\n- `b.ts:1`: other file',
  });
});

it('refuses when the pull request moved on', async () => {
  const { client, posts } = clientWith({ head: 'newer' });
  const inline = { comments: [{ path: 'a.ts', line: 2, body: 'x' }], headSha: 'sha' };
  await expect(submitReview(client, REF, 'COMMENT', '', inline)).rejects.toThrow('received new commits');
  expect(posts()).toEqual([]);
});

it('explains that the own pull request cannot be approved, and hides secrets in other errors', async () => {
  const own = Object.assign(new Error('Unprocessable Entity: "Can not approve your own pull request"'), { status: 422 });
  await expect(submitReview(clientWith({ error: own }).client, REF, 'APPROVE', '')).rejects.toThrow('Send it as a comment instead');
  const other = new Error('Bad ghp_secret');
  await expect(submitReview(clientWith({ error: other }).client, REF, 'APPROVE', '')).rejects.toThrow('Bad [REDACTED]');
});
