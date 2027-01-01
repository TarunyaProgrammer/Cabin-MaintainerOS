import { z } from 'zod';
import { RepoRulesUpdateSchema } from '@cabin/shared';
import { handle, IpcContext } from './context';

export function registerRepoRulesHandlers(ctx: IpcContext): void {
  handle(ctx, 'repo-rules:get', z.tuple([]), () => ctx.repoRules.get());
  handle(ctx, 'repo-rules:save', z.tuple([RepoRulesUpdateSchema]), (update) => ctx.repoRules.save(update));
}
