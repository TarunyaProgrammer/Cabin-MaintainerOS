import * as fs from 'fs';
import { z } from 'zod';
import { GitService, resolveRepoPath } from '@cabin/git';
import { AntigravityProvider } from '@cabin/providers';
import { ReviewPipeline } from '@cabin/review-engine';
import { KeyedLock } from '../keyed-lock';
import { getLocalReviewState, recordDecision } from '../review-history';
import {
  ChatContextSchema,
  CommentSchema,
  NullableReviewResultSchema,
  OwnerSchema,
  PrNumberSchema,
  QuestionSchema,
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

// GitHub names are case-insensitive, and so are the clone paths on macOS and Windows
const cloneKey = (owner: string, repo: string) => `${owner}/${repo}`.toLowerCase();
const prKey = (owner: string, repo: string, prNumber: number) => `${cloneKey(owner, repo)}/${prNumber}`;

const branchArgs = z.tuple([OwnerSchema, RepoNameSchema, PrNumberSchema, TargetBranchSchema]);

export function registerReviewHandlers(ctx: IpcContext): void {
  const lock = new KeyedLock();
  // Base branch of each prepared PR as GitHub reported it. The UI's value may predate a retarget.
  const preparedTargets = new Map<string, string>();

  handle(ctx, 'review:prepare', branchArgs, (owner, repo, prNumber, targetBranch) =>
    lock.run(cloneKey(owner, repo), async () => {
      const github = await ctx.getGitHub();
      const pipeline = new ReviewPipeline(new GitService(await ctx.settings.getToken()), github, ctx.reposDir);
      // The pipeline looks the base branch up itself, so an empty target is fine
      const result = await pipeline.execute(owner, repo, prNumber, targetBranch, (progress) =>
        ctx.send('review:progress-update', progress)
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

  handle(ctx, 'review:run-ai', branchArgs, async (owner, repo, prNumber) => {
    const localPath = resolveRepoPath(ctx.reposDir, owner, repo);
    const diff = await lock.run(cloneKey(owner, repo), async () => {
      if (!fs.existsSync(localPath)) {
        throw new Error(`${owner}/${repo} has not been cloned yet. Prepare the review first.`);
      }
      const targetBranch =
        preparedTargets.get(prKey(owner, repo, prNumber)) ??
        (await (await ctx.getGitHub()).fetchPRDetails(owner, repo, prNumber)).base.ref;
      return new GitService(await ctx.settings.getToken()).getPullRequestDiff(localPath, prNumber, targetBranch);
    });
    return new AntigravityProvider().review({
      diff,
      prNumber,
      executablePath: await ctx.settings.getAntigravityPath(),
      onLog: (chunk) => ctx.send('review:log-update', chunk),
    });
  });

  handle(
    ctx,
    'review:chat',
    z.tuple([OwnerSchema, RepoNameSchema, PrNumberSchema, QuestionSchema, ChatContextSchema]),
    async (_owner, _repo, prNumber, question, context) =>
      new AntigravityProvider().chat({
        prNumber,
        executablePath: await ctx.settings.getAntigravityPath(),
        question,
        context,
        onLog: (chunk) => ctx.send('review:chat-log', chunk),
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
