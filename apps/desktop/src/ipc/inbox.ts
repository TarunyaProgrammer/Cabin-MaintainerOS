import { z } from 'zod';
import {
  approveWorkflowRuns,
  MAX_BULK_MERGES,
  mergeMany,
  mergePullRequest,
  rerunFailedRuns,
} from '@cabin/github';
import { ActionResult, MergeMethodSchema, PinnedPullRef, PinnedPullRefSchema } from '@cabin/shared';
import { handle, IpcContext } from './context';

const describeRef = (ref: PinnedPullRef) =>
  `${ref.owner}/${ref.repo}#${ref.number}@${ref.expectedHeadSha.slice(0, 7)}`;

export function registerInboxHandlers(ctx: IpcContext): void {
  /** Logs the attempt and every outcome, then refreshes the inbox without making the caller wait. */
  const perform = async (
    name: string,
    refs: PinnedPullRef[],
    action: () => Promise<ActionResult[]>
  ): Promise<ActionResult[]> => {
    console.log(`[Action] ${name}: ${refs.map(describeRef).join(', ')}`);
    try {
      const results = await action();
      for (const { ref, ok, message } of results) {
        console.log(`[Action] ${name} ${ref.owner}/${ref.repo}#${ref.number} ${ok ? 'done' : 'failed'}: ${message}`);
      }
      return results;
    } finally {
      void ctx.inbox.refreshAfterAction();
    }
  };

  handle(ctx, 'inbox:get', z.tuple([]), () => ctx.inbox.get());

  handle(ctx, 'inbox:refresh', z.tuple([z.boolean().optional()]), (force) => ctx.inbox.refresh(force));

  handle(ctx, 'inbox:approve-ci', z.tuple([PinnedPullRefSchema]), async (ref) => {
    const { client } = await ctx.getGitHub();
    return (await perform('approve-ci', [ref], async () => [await approveWorkflowRuns(client, ref)]))[0];
  });

  handle(
    ctx,
    'inbox:merge',
    z.tuple([PinnedPullRefSchema, MergeMethodSchema, z.boolean()]),
    async (ref, method, allowWithoutChecks) => {
      const { client } = await ctx.getGitHub();
      const merge = async () => [await mergePullRequest(client, ref, method, allowWithoutChecks)];
      return (await perform(`merge (${method})`, [ref], merge))[0];
    }
  );

  handle(
    ctx,
    'inbox:merge-bots',
    z.tuple([z.array(PinnedPullRefSchema).min(1).max(MAX_BULK_MERGES), MergeMethodSchema]),
    async (refs, method) => {
      const { client } = await ctx.getGitHub();
      return perform(`merge-bots (${method})`, refs, () => mergeMany(client, refs, method));
    }
  );

  handle(ctx, 'inbox:rerun', z.tuple([PinnedPullRefSchema]), async (ref) => {
    const { client } = await ctx.getGitHub();
    return (await perform('rerun', [ref], async () => [await rerunFailedRuns(client, ref)]))[0];
  });
}
