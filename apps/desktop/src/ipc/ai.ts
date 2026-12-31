import { z } from 'zod';
import { CliProvider, detectTools } from '@cabin/providers';
import { AiLogEvent, AiToolIdSchema } from '@cabin/shared';
import { resolveAiTool } from '../ai-tool';
import { ChatContextSchema, OwnerSchema, PrNumberSchema, QuestionSchema, RepoNameSchema } from '../validators';
import { handle, IpcContext } from './context';

export function registerAiHandlers(ctx: IpcContext): void {
  handle(ctx, 'ai:detect', z.tuple([]), async () => detectTools((await ctx.settings.getAiSettings()).aiToolPaths));

  handle(
    ctx,
    'review:chat',
    z.tuple([
      OwnerSchema,
      RepoNameSchema,
      PrNumberSchema,
      QuestionSchema,
      ChatContextSchema,
      AiToolIdSchema.optional(),
    ]),
    async (owner, repo, prNumber, question, context, requested) => {
      const { tool, executablePath } = await resolveAiTool(ctx.settings, requested);
      return new CliProvider(tool).chat({
        prNumber,
        executablePath,
        question,
        context,
        onLog: (chunk) => {
          const event: AiLogEvent = { owner, repo, prNumber, tool, chunk };
          ctx.send('review:chat-log', event);
        },
      });
    }
  );
}
