import { z } from 'zod';
import { AssignClaimSchema, ContributorPolicySchema, ItemRefSchema } from '@cabin/shared';
import { handle, IpcContext } from './context';

export function registerContributorHandlers(ctx: IpcContext): void {
  const { contributors } = ctx;

  handle(ctx, 'contributors:get', z.tuple([]), () => contributors.getSnapshot());

  handle(ctx, 'contributors:refresh', z.tuple([z.boolean().optional()]), (force) => contributors.refresh(force));

  handle(ctx, 'contributors:get-policy', z.tuple([]), () => contributors.getPolicy());

  handle(ctx, 'contributors:save-policy', z.tuple([ContributorPolicySchema]), (policy) => contributors.savePolicy(policy));

  handle(ctx, 'contributors:assign', z.tuple([AssignClaimSchema]), (input) => contributors.assign(input));

  handle(ctx, 'contributors:unassign', z.tuple([ItemRefSchema, AssignClaimSchema.shape.login]), (ref, login) =>
    contributors.unassign(ref, login)
  );
}
