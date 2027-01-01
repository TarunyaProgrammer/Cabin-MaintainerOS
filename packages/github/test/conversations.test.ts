import { expect, it } from 'vitest';
import type { Octokit } from 'octokit';
import { fetchOwnComments, fetchThread } from '../src/index';

const clientWith = (data: any) => ({ graphql: async () => data }) as unknown as Octokit;
const REF = { owner: 'acme', repo: 'app', number: 7 };
const user = (login: string) => ({ __typename: 'User', login });

it('reads a conversation in order, starting with its author', async () => {
  const item = {
    title: 'T', body: 'first', author: user('ann'),
    comments: { nodes: [{ body: 'third', createdAt: '2026-01-03', author: null }, { body: ' ', createdAt: '2026-01-04', author: user('x') }] },
    reviews: { nodes: [{ body: 'second', createdAt: '2026-01-02', author: { __typename: 'Bot', login: 'ci' } }] },
  };
  const thread = await fetchThread(clientWith({ viewer: { login: 'me' }, repository: { item } }), REF);
  expect(thread).toMatchObject({ viewer: 'me', title: 'T' });
  expect(thread.comments.map(({ login, isBot, body }) => [login, isBot, body])).toEqual([
    ['ann', false, 'first'], ['ci', true, 'second'], ['ghost', true, 'third'],
  ]);
  await expect(fetchThread(clientWith({ viewer: { login: 'me' }, repository: { item: null } }), REF)).rejects.toThrow('was not found');
});

it('returns own comments from public repositories only, newest first', async () => {
  const comment = (body: string, createdAt: string, isPrivate = false) => ({ body, createdAt, repository: { isPrivate } });
  const viewer = {
    issueComments: { nodes: [comment('old', '2026-01-01'), comment('secret', '2026-01-05', true)] },
    contributionsCollection: { pullRequestReviewContributions: { nodes: [{ pullRequestReview: comment('new', '2026-01-02') }, { pullRequestReview: null }] } },
  };
  expect(await fetchOwnComments(clientWith({ viewer }))).toEqual(['new', 'old']);
});
