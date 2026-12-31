import { z } from 'zod';
import { AiToolIdSchema, MAX_JOBS_PER_BATCH, ReviewRequestSchema } from '@cabin/shared';
import { handle, IpcContext } from './context';

const JobIdSchema = z.uuid();
const JobIdsSchema = z.array(JobIdSchema).max(1000);
const QueueOptionsSchema = z.object({ tool: AiToolIdSchema.optional(), first: z.boolean().optional() });

export function registerReviewJobHandlers(ctx: IpcContext): void {
  handle(ctx, 'reviews:list', z.tuple([]), () => ctx.reviews.list());
  handle(
    ctx,
    'reviews:queue',
    z.tuple([z.array(ReviewRequestSchema).min(1).max(MAX_JOBS_PER_BATCH), QueueOptionsSchema.optional()]),
    (requests, options) => ctx.reviews.queue(requests, options)
  );
  handle(ctx, 'reviews:cancel', z.tuple([JobIdsSchema]), (ids) => ctx.reviews.cancel(ids));
  handle(ctx, 'reviews:retry', z.tuple([JobIdSchema]), (id) => ctx.reviews.retry(id));
  handle(ctx, 'reviews:seen', z.tuple([JobIdsSchema]), (ids) => ctx.reviews.markSeen(ids));
}
