import { z } from 'zod';
import { GitService } from '@cabin/git';
import { ReviewPipeline } from '@cabin/review-engine';
import { cloneKey, cloneLock, prKey, preparedTargets } from '../clones';
import { getLocalReviewState, recordDecision } from '../review-history';
import {
  CommentSchema,
  NullableReviewResultSchema,
  OwnerSchema,
  PrNumberSchema,
  RepoNameSchema,
  ReviewActionSchema,
  TargetBranchSchema,
} from '../validators';
import { handle, IpcContext } from './context';

const DECISIONS = {
  APPROVE: 'approve',
  REQUEST_CHANGES: 'request_changes',
  COMMENT: 'comment',
} as const;

export function registerReviewHandlers(ctx: IpcContext): void {
  const prepareArgs = z.tuple([OwnerSchema, RepoNameSchema, PrNumberSchema, TargetBranchSchema]);

  handle(ctx, 'review:prepare', prepareArgs, (owner, repo, prNumber, targetBranch) =>
    cloneLock.run(cloneKey(owner, repo), async () => {
      const github = await ctx.getGitHub();
      const pipeline = new ReviewPipeline(new GitService(await ctx.settings.getToken()), github, ctx.reposDir);
      // The pipeline looks the base branch up itself, so an empty target is fine
      const result = await pipeline.execute(owner, repo, prNumber, targetBranch, (progress) =>
        ctx.send('review:progress-update', { owner, repo, prNumber, ...progress })
      );
      preparedTargets.set(prKey(owner, repo, prNumber), result.pullRequest.targetBranch);

      await ctx.db.saveRepository({
        id: `${owner}/${repo}`,
        name: repo,
        owner,
        localPath: result.localPath,
        lastSyncedAt: new Date().toISOString(),
      });

      // The pipeline knows nothing about earlier decisions made in Cabin
      const reviewState = await getLocalReviewState(ctx.db, owner, repo, prNumber);
      return { ...result, pullRequest: { ...result.pullRequest, ...reviewState } };
    })
  );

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
    ]),
    async (owner, repo, prNumber, action, comment, reviewResult) => {
      await (await ctx.getGitHub()).submitReview(owner, repo, prNumber, action, comment);
      await recordDecision(ctx.db, { owner, repo, prNumber, decision: DECISIONS[action], comment, reviewResult });
    }
  );
}
