import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import { GitService, resolveRepoPath } from '@cabin/git';
import { loadReview, prepareLocalCopy } from '@cabin/review-engine';
import { cloneKey, cloneLock } from '../clones';
import { getLocalReviewState, recordDecision } from '../review-history';
import {
  CommentSchema,
  InlineReviewSchema,
  NullableReviewResultSchema,
  OwnerSchema,
  PrNumberSchema,
  RepoNameSchema,
  ReviewActionSchema,
} from '../validators';
import { handle, IpcContext } from './context';

const DECISIONS = {
  APPROVE: 'approve',
  REQUEST_CHANGES: 'request_changes',
  COMMENT: 'comment',
} as const;

export function registerReviewHandlers(ctx: IpcContext): void {
  const prArgs = z.tuple([OwnerSchema, RepoNameSchema, PrNumberSchema]);

  handle(ctx, 'review:load', prArgs, async (owner, repo, prNumber) => {
    const readAt = new Date().toISOString();
    const review = await loadReview(await ctx.getGitHub(), owner, repo, prNumber);
    void ctx.reviews.updateHeads([{ owner, repo, number: prNumber, headSha: review.headSha }], readAt);

    // GitHub knows nothing about earlier decisions made in Cabin
    const reviewState = await getLocalReviewState(ctx.db, owner, repo, prNumber);
    return { ...review, pullRequest: { ...review.pullRequest, ...reviewState } };
  });

  handle(ctx, 'review:prepare-local', prArgs, (owner, repo, prNumber) =>
    cloneLock.run(cloneKey(owner, repo), async () => {
      const git = new GitService(await ctx.settings.getToken());
      const localPath = await prepareLocalCopy(
        git,
        await ctx.getGitHub(),
        ctx.reposDir,
        { owner, repoName: repo, prNumber },
        (progress) => ctx.send('review:progress-update', { owner, repo, prNumber, ...progress })
      );
      await ctx.db.saveRepository({
        id: `${owner}/${repo}`,
        name: repo,
        owner,
        localPath,
        lastSyncedAt: new Date().toISOString(),
      });
      return { localPath };
    })
  );

  handle(ctx, 'review:local-path', z.tuple([OwnerSchema, RepoNameSchema]), (owner, repo) => {
    const localPath = resolveRepoPath(ctx.reposDir, owner, repo);
    return fs.existsSync(path.join(localPath, '.git')) ? localPath : null;
  });

  // Bypasses GitHub
  handle(
    ctx,
    'review:resolve-locally',
    z.tuple([OwnerSchema, RepoNameSchema, PrNumberSchema, CommentSchema]),
    (owner, repo, prNumber, comment) =>
      recordDecision(ctx.db, { owner, repo, prNumber, decision: 'resolved_locally', comment, reviewResult: null })
  );

  handle(
    ctx,
    'github:submit-review',
    z.tuple([
      OwnerSchema,
      RepoNameSchema,
      PrNumberSchema,
      ReviewActionSchema,
      CommentSchema,
      NullableReviewResultSchema,
      InlineReviewSchema.optional(),
    ]),
    async (owner, repo, prNumber, action, comment, reviewResult, inline) => {
      await (await ctx.getGitHub()).submitReview(owner, repo, prNumber, action, comment, inline);
      await recordDecision(ctx.db, { owner, repo, prNumber, decision: DECISIONS[action], comment, reviewResult });
    }
  );
}
