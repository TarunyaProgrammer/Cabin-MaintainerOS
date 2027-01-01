import { z } from 'zod';
import { RepoListSchema } from '@cabin/shared';
import { handle, IpcContext } from './context';

const EntryIdSchema = z.string().regex(/^[0-9a-f]{32}$/, 'Invalid assignment');

export function registerAutoAssignHandlers(ctx: IpcContext): void {
  handle(ctx, 'auto-assign:list', z.tuple([]), () => ctx.autoAssign.list());
  handle(ctx, 'auto-assign:undo', z.tuple([EntryIdSchema]), (id) => ctx.autoAssign.undo(id));
  handle(ctx, 'auto-assign:preview', z.tuple([RepoListSchema]), (repos) => ctx.autoAssign.preview(repos));
}
