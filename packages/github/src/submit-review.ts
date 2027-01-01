import type { Octokit } from 'octokit';
import type { InlineComment, ItemRef } from '@cabin/shared';
import { errorMessage } from './common';
import { fetchPullDiff, FileChange, parseDiff } from './pull-diff';

export type ReviewEvent = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';

export interface InlineReview {
  comments: InlineComment[];
  /** The commit that was reviewed. */
  headSha: string;
}

const SUGGESTION_BLOCK = /\n*^(`{3,})suggestion\b[^\n]*\n[\s\S]*?^\1`*[ \t]*$/gm;

/** Lines GitHub accepts comments on: those that a hunk shows in the new version. */
export function isCommentable(changes: FileChange[], path: string, line: number): boolean {
  const change = changes.find((candidate) => candidate.path === path);
  return !!change && change.lines.some((entry) => entry.kind !== 'removed' && entry.line === line);
}

/** Puts comments that GitHub would refuse into the body. A suggestion works only on its line, so it is left out. */
export function placeComments(body: string, comments: InlineComment[], changes: FileChange[]) {
  const accepted = comments.filter(({ path, line }) => isCommentable(changes, path, line));
  const moved = comments
    .filter((comment) => !accepted.includes(comment))
    .map(({ path, line, body: text }) => `- \`${path}:${line}\`: ${text.replace(SUGGESTION_BLOCK, '').trim()}`);
  return { accepted, body: [body.trimEnd(), moved.join('\n')].filter(Boolean).join('\n\n') };
}

function explain(err: any, event: ReviewEvent): Error {
  const message = errorMessage(err);
  if (/own pull request/i.test(`${message} ${JSON.stringify(err?.response?.data?.errors ?? '')}`)) {
    const action = event === 'APPROVE' ? 'approve' : 'request changes on';
    return new Error(`GitHub does not let you ${action} your own pull request. Send it as a comment instead.`);
  }
  return new Error(message);
}

/** Sends one review. It is never sent twice, because a repeated request would post everything again. */
export async function submitReview(
  client: Octokit,
  ref: ItemRef,
  event: ReviewEvent,
  body: string,
  inline?: InlineReview
): Promise<void> {
  const review: { body: string; commit_id?: string; comments?: object[] } = { body };
  if (inline && inline.comments.length > 0) {
    const { diff, headSha } = await fetchPullDiff(client, ref);
    if (headSha !== inline.headSha) {
      throw new Error(
        'Not sent: this pull request received new commits after the review, so the line comments may no longer fit. Run the review again, or send it without line comments.'
      );
    }
    const placed = placeComments(body, inline.comments, parseDiff(diff));
    review.body = placed.body;
    review.commit_id = headSha;
    review.comments = placed.accepted.map(({ path, line, body: text }) => ({ path, line, side: 'RIGHT', body: text }));
  }
  try {
    await client.request('POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews', {
      owner: ref.owner,
      repo: ref.repo,
      pull_number: ref.number,
      event,
      ...review,
      request: { retries: 0, failFast: true },
    } as any);
  } catch (err) {
    throw explain(err, event);
  }
}
