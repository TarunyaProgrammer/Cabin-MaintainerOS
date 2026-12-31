import * as fs from 'fs';
import { z } from 'zod';
import { GitService, resolveRepoPath } from '@cabin/git';
import { CliProvider, detectTools, locateTool } from '@cabin/providers';
import { AI_TOOL_LABELS, AiLogEvent, AiRunRef, AiToolId, AiToolIdSchema } from '@cabin/shared';
import { cloneKey, cloneLock, prKey, preparedTargets } from '../clones';
import {
  ChatContextSchema,
  OwnerSchema,
  PrNumberSchema,
  QuestionSchema,
  RepoNameSchema,
  TargetBranchSchema,
} from '../validators';
import { handle, IpcContext } from './context';

const prArgs = [OwnerSchema, RepoNameSchema, PrNumberSchema] as const;

export function registerAiHandlers(ctx: IpcContext): void {
  const activeReviews = new Map<string, AbortController>();
  const runKey = ({ owner, repo, prNumber, tool }: AiRunRef) => `${prKey(owner, repo, prNumber)}/${tool}`;

  const resolveTool = async (requested?: AiToolId): Promise<{ tool: AiToolId; executablePath: string }> => {
    const { aiTool, aiToolPaths } = await ctx.settings.getAiSettings();
    if (!aiTool) throw new Error('AI review is off. Choose a tool in Settings to use it.');
    const tool = requested ?? aiTool;
    return { tool, executablePath: await locateTool(tool, aiToolPaths[tool]) };
  };

  const logTo = (channel: string, ref: AiRunRef) => (chunk: string) => {
    const event: AiLogEvent = { ...ref, chunk };
    ctx.send(channel, event);
  };

  const readDiff = (owner: string, repo: string, prNumber: number): Promise<string> =>
    cloneLock.run(cloneKey(owner, repo), async () => {
      const localPath = resolveRepoPath(ctx.reposDir, owner, repo);
      if (!fs.existsSync(localPath)) {
        throw new Error(`${owner}/${repo} has not been cloned yet. Prepare the review first.`);
      }
      const targetBranch =
        preparedTargets.get(prKey(owner, repo, prNumber)) ??
        (await (await ctx.getGitHub()).fetchPRDetails(owner, repo, prNumber)).base.ref;
      return new GitService(await ctx.settings.getToken()).getPullRequestDiff(localPath, prNumber, targetBranch);
    });

  handle(ctx, 'ai:detect', z.tuple([]), async () => detectTools((await ctx.settings.getAiSettings()).aiToolPaths));

  handle(
    ctx,
    'review:run-ai',
    z.tuple([...prArgs, TargetBranchSchema, AiToolIdSchema.optional()]),
    async (owner, repo, prNumber, _targetBranch, requested) => {
      const { tool, executablePath } = await resolveTool(requested);
      const ref = { owner, repo, prNumber, tool };
      const key = runKey(ref);
      if (activeReviews.has(key)) {
        throw new Error(`${AI_TOOL_LABELS[tool]} is already reviewing this pull request.`);
      }

      const controller = new AbortController();
      activeReviews.set(key, controller);
      try {
        return await new CliProvider(tool).review({
          diff: await readDiff(owner, repo, prNumber),
          prNumber,
          executablePath,
          signal: controller.signal,
          onLog: logTo('review:log-update', ref),
        });
      } finally {
        activeReviews.delete(key);
      }
    }
  );

  handle(ctx, 'ai:cancel', z.tuple([...prArgs, AiToolIdSchema]), (owner, repo, prNumber, tool) => {
    activeReviews.get(runKey({ owner, repo, prNumber, tool }))?.abort();
  });

  handle(
    ctx,
    'review:chat',
    z.tuple([...prArgs, QuestionSchema, ChatContextSchema, AiToolIdSchema.optional()]),
    async (owner, repo, prNumber, question, context, requested) => {
      const { tool, executablePath } = await resolveTool(requested);
      return new CliProvider(tool).chat({
        prNumber,
        executablePath,
        question,
        context,
        onLog: logTo('review:chat-log', { owner, repo, prNumber, tool }),
      });
    }
  );
}
