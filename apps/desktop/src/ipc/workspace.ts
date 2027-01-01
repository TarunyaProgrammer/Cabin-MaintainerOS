import { z } from 'zod';
import { ItemRefSchema, NoteSchema, SnoozeSchema } from '@cabin/shared';
import { MAX_KEPT_NOTIFICATIONS } from '../notification-service';
import { WorkspacePrefsUpdateSchema } from '../prefs-service';
import { handle, IpcContext } from './context';

const NOTE_KEY = /^(@[A-Za-z0-9][A-Za-z0-9_-]{0,99}(\[bot\])?|[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}#[1-9]\d{0,9})$/;
const NoteInputSchema = NoteSchema.extend({ key: z.string().regex(NOTE_KEY, 'Invalid note key') });
const ReadIdsSchema = z.union([z.literal('all'), z.array(z.string().min(1).max(400)).max(MAX_KEPT_NOTIFICATIONS)]);

export function registerWorkspaceHandlers(ctx: IpcContext): void {
  handle(ctx, 'workspace:get', z.tuple([]), () => ctx.workspace.get());
  handle(ctx, 'workspace:refresh', z.tuple([z.boolean().optional()]), (force) => ctx.workspace.refresh(force));

  handle(ctx, 'prefs:get', z.tuple([]), () => ctx.prefs.getPrefs());
  handle(ctx, 'prefs:save', z.tuple([WorkspacePrefsUpdateSchema]), (update) => ctx.prefs.savePrefs(update));

  handle(ctx, 'snooze:list', z.tuple([]), () => ctx.prefs.getSnoozes());
  handle(ctx, 'snooze:add', z.tuple([ItemRefSchema, SnoozeSchema.shape.until]), async (ref, until) => {
    const snoozes = await ctx.prefs.snooze(ref, until);
    void ctx.notifications.updateBadge();
    return snoozes;
  });
  handle(ctx, 'snooze:remove', z.tuple([ItemRefSchema]), async (ref) => {
    const snoozes = await ctx.prefs.unsnooze(ref);
    void ctx.notifications.updateBadge();
    return snoozes;
  });

  handle(ctx, 'notes:list', z.tuple([]), () => ctx.prefs.getNotes());
  handle(ctx, 'notes:save', z.tuple([NoteInputSchema]), (note) => ctx.prefs.saveNote(note));

  handle(ctx, 'notifications:list', z.tuple([]), () => ctx.notifications.list());
  handle(ctx, 'notifications:read', z.tuple([ReadIdsSchema]), (ids) => ctx.notifications.markRead(ids));
}
