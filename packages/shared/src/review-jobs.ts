import { z } from 'zod';
import type { AiToolId, ReviewResult } from './index';
import { ItemRef, ItemRefSchema } from './maintainer';

/** Order of a job's life. "ready", "failed" and "cancelled" are final. */
export type ReviewJobState = 'waiting' | 'fetching' | 'reviewing' | 'writing' | 'ready' | 'failed' | 'cancelled';

/** One AI review of one pull request by one tool. Runs in the main process, whatever page is open. */
export interface ReviewJob {
  id: string;
  ref: ItemRef;
  title: string;
  author: string;
  tool: AiToolId;
  state: ReviewJobState;
  /** The commit that was reviewed. Null until the changes were fetched. */
  headSha: string | null;
  /** True when the pull request received commits after headSha. */
  outdated: boolean;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  result: ReviewResult | null;
  error: string | null;
  /** The user opened the result, so it leaves the panel. */
  seen: boolean;
}

export const MAX_JOBS_PER_BATCH = 25;

export const ReviewRequestSchema = z.object({
  ref: ItemRefSchema,
  title: z.string().max(1000),
  author: z.string().max(100),
});
export type ReviewRequest = z.infer<typeof ReviewRequestSchema>;
