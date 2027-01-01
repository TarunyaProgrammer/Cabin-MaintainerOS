import { z } from 'zod';
import { fetchThread } from '@cabin/github';
import { CliProvider, detectTools } from '@cabin/providers';
import { AiLogEvent, AiToolIdSchema, WriteRequestSchema, WritingStyleSchema } from '@cabin/shared';
import { resolveAiTool } from '../ai-tool';
import { InFlight } from '../in-flight';
import { ChatContextSchema, OwnerSchema, PrNumberSchema, QuestionSchema, RepoNameSchema } from '../validators';
import { handle, IpcContext } from './context';

const WRITE_TIMEOUT_MS = 3 * 60 * 1000;

export function registerAiHandlers(ctx: IpcContext): void {
  const writes = new InFlight();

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

  // Only returns text for the user to edit
  handle(ctx, 'ai:write', z.tuple([WriteRequestSchema]), (request) =>
    writes.share(request, async () => {
      const { ref, kind, note, current, tool: requested } = request;
      const { tool, executablePath } = await resolveAiTool(ctx.settings, requested);
      const [thread, style] = await Promise.all([
        fetchThread((await ctx.getGitHub()).client, ref),
        ctx.writingStyle.getForWriting(),
      ]);
      const provider = new CliProvider(tool, { timeoutMs: WRITE_TIMEOUT_MS });
      return { text: await provider.writeText({ executablePath, kind, note, current, thread, style }) };
    })
  );

  handle(ctx, 'writing-style:get', z.tuple([]), () => ctx.writingStyle.get());
  handle(ctx, 'writing-style:save', z.tuple([WritingStyleSchema]), (style) => ctx.writingStyle.save(style));
  handle(ctx, 'writing-style:learn', z.tuple([]), () => ctx.writingStyle.learn());
}
