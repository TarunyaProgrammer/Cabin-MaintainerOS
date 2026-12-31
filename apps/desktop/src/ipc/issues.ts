import { z } from 'zod';
import { AiToolIdSchema, IssueChangeSchema, IssueRefsSchema, ItemRefSchema, NewIssueSchema, RepoRefSchema } from '@cabin/shared';
import { InFlight } from '../in-flight';
import { draftIssue } from '../issue-draft';
import { handle, IpcContext } from './context';

const { owner: OwnerSchema, repo: RepoSchema } = RepoRefSchema.shape;

const DraftInputSchema = RepoRefSchema.extend({
  note: z.string().trim().min(1, 'The note is empty').max(10_000),
  tool: AiToolIdSchema.optional(),
});

export function registerIssueHandlers(ctx: IpcContext): void {
  const drafts = new InFlight();

  handle(ctx, 'issues:get', z.tuple([]), () => ctx.issues.get());

  handle(ctx, 'issues:refresh', z.tuple([z.boolean().optional()]), (force) => ctx.issues.refresh(force));

  handle(ctx, 'issues:detail', z.tuple([ItemRefSchema]), (ref) => ctx.issues.getDetail(ref));

  handle(ctx, 'issues:options', z.tuple([OwnerSchema, RepoSchema]), (owner, repo) => ctx.issues.getOptions(owner, repo));

  handle(ctx, 'issues:change', z.tuple([IssueRefsSchema, IssueChangeSchema]), async (refs, change) => {
    const results = await ctx.issues.change(refs, change);
    for (const { ref, ok, message } of results) {
      console.log(`[Action] ${change.type} ${ref.owner}/${ref.repo}#${ref.number} ${ok ? 'done' : 'failed'}: ${message}`);
    }
    return results;
  });

  handle(ctx, 'issues:create', z.tuple([NewIssueSchema]), async (input) => {
    const created = await ctx.issues.create(input);
    console.log(`[Action] create issue in ${input.owner}/${input.repo} ${created.ok ? 'done' : 'failed'}: ${created.message}`);
    return created;
  });

  handle(ctx, 'issues:draft', z.tuple([DraftInputSchema]), (input) =>
    drafts.share(input, () =>
      draftIssue(
        {
          settings: ctx.settings,
          getClient: async () => (await ctx.getGitHub()).client,
          getOptions: (owner, repo) => ctx.issues.getOptions(owner, repo),
          getIssues: () => ctx.issues.get(),
        },
        input
      )
    )
  );
}
