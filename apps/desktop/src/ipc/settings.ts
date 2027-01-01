import { z } from 'zod';
import { resolveRepoPath } from '@cabin/git';
import { SettingsUpdateSchema } from '@cabin/shared';
import { RepositoryIdSchema, RepositoryInputSchema } from '../validators';
import { handle, IpcContext } from './context';

export function registerSettingsHandlers(ctx: IpcContext): void {
  handle(ctx, 'db:get-settings', z.tuple([]), () => ctx.settings.getPublicSettings());

  handle(ctx, 'db:save-settings', z.tuple([SettingsUpdateSchema]), async (update) => {
    await ctx.settings.save(update);
    if (update.githubToken !== undefined) {
      ctx.sync.resetThrottle();
      ctx.inbox.resetThrottle();
      ctx.workspace.resetThrottle();
      ctx.activity.resetThrottle();
    }
  });

  handle(ctx, 'db:get-repositories', z.tuple([]), () => ctx.db.getRepositories());

  handle(ctx, 'db:save-repository', z.tuple([RepositoryInputSchema]), ({ owner, name, lastSyncedAt }) =>
    ctx.db.saveRepository({
      id: `${owner}/${name}`,
      name,
      owner,
      localPath: resolveRepoPath(ctx.reposDir, owner, name),
      lastSyncedAt,
    })
  );

  handle(ctx, 'db:delete-repository', z.tuple([RepositoryIdSchema]), (id) => ctx.db.deleteRepository(id));

  handle(ctx, 'db:get-review-sessions', z.tuple([]), () => ctx.db.getReviewSessions());
}
