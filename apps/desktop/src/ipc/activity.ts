import { z } from 'zod';
import { handle, IpcContext } from './context';

export function registerActivityHandlers(ctx: IpcContext): void {
  handle(ctx, 'activity:get', z.tuple([]), () => ctx.activity.getStatus());
  handle(ctx, 'activity:refresh', z.tuple([]), () => ctx.activity.refresh(true));
}
