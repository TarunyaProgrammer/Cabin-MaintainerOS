import { z } from 'zod';
import { AutomationRuleSchema, RepoRefSchema, SavedReplySchema } from '@cabin/shared';
import { createWeeklyReport } from '@cabin/github';
import { CommentSchema } from '../validators';
import { handle, IpcContext } from './context';

const MAX_SAVED = 100;

const ProposalIdSchema = z.string().regex(/^[0-9a-f]{32}$/, 'Invalid proposal');
const RepositoryNameSchema = z
  .string()
  .max(140)
  .refine((name) => {
    const [owner, repo, ...rest] = name.split('/');
    return rest.length === 0 && RepoRefSchema.safeParse({ owner, repo }).success;
  }, 'Repositories must have the form owner/repository');
const ReportInputSchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  repositories: z.array(RepositoryNameSchema).max(100),
});

export function registerAutomationHandlers(ctx: IpcContext): void {
  handle(ctx, 'automation:get', z.tuple([]), () => ctx.automation.get());

  handle(ctx, 'automation:save-rules', z.tuple([z.array(AutomationRuleSchema).max(MAX_SAVED)]), (rules) =>
    ctx.automation.saveRules(rules)
  );

  handle(ctx, 'automation:save-replies', z.tuple([z.array(SavedReplySchema).max(MAX_SAVED)]), (replies) =>
    ctx.automation.saveReplies(replies)
  );

  handle(ctx, 'automation:evaluate', z.tuple([]), () => ctx.automation.evaluate());

  handle(ctx, 'automation:approve', z.tuple([ProposalIdSchema, CommentSchema.optional()]), (id, editedBody) =>
    ctx.automation.approve(id, editedBody)
  );

  handle(ctx, 'automation:dismiss', z.tuple([ProposalIdSchema]), (id) => ctx.automation.dismiss(id));

  handle(ctx, 'automation:report', z.tuple([ReportInputSchema]), async (input) =>
    createWeeklyReport((await ctx.getGitHub()).client, input)
  );
}
