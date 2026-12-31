import { z } from 'zod';
import { AiToolIdSchema } from './ai-tools';
import { ItemRefSchema } from './maintainer';

/** How the user writes on GitHub. Every text the AI writes for them follows it. Stored only on this computer. */
export const WritingStyleSchema = z.object({
  /** The user's own wishes, e.g. "short, no smileys". */
  instructions: z.string().max(1_000).default(''),
  /** Real comments of the user, with names replaced by "@name". */
  examples: z.array(z.string().trim().min(1).max(500)).max(12).default([]),
});
export type WritingStyle = z.infer<typeof WritingStyleSchema>;

/** A comment on one line of the new version of a file. */
export const InlineCommentSchema = z.object({
  path: z.string().min(1).max(1_000),
  line: z.number().int().positive(),
  body: z.string().trim().min(1).max(10_000),
});
export type InlineComment = z.infer<typeof InlineCommentSchema>;

export const MAX_INLINE_COMMENTS = 30;

/** Text for the user to edit. Nothing is ever posted by writing it. */
export const WriteRequestSchema = z.object({
  ref: ItemRefSchema,
  kind: z.enum(['issue_reply', 'pull_comment']),
  /** What the user wants to say, in a few rough words. Empty: answer the last open question. */
  note: z.string().max(5_000),
  /** Text to rewrite, when there is one already. */
  current: z.string().max(65_536).optional(),
  tool: AiToolIdSchema.optional(),
});
export type WriteRequest = z.infer<typeof WriteRequestSchema>;
