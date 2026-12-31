import { z } from 'zod';
import { ReviewResultSchema } from '@cabin/shared';

const MAX_COMMENT_CHARS = 65536; // GitHub's own limit
const MAX_REVIEW_RESULT_CHARS = 1024 * 1024;
const MAX_CHAT_CONTEXT_CHARS = 1024 * 1024;
const MAX_URL_CHARS = 2048;

export const OwnerSchema = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,99}$/, 'Invalid repository owner');
export const RepoNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9._-]{1,100}$/, 'Invalid repository name')
  .refine((name) => name !== '.' && name !== '..', 'Invalid repository name');
export const PrNumberSchema = z.number().int().positive().max(2 ** 31 - 1);

/** Empty means "look it up on GitHub". */
export const TargetBranchSchema = z
  .string()
  .max(255)
  .refine(
    (name) => name === '' || (!/[\x00-\x20\x7f~^:?*[\\]/.test(name) && !name.startsWith('-') && !name.includes('..')),
    'Invalid branch name'
  );

export const CommentSchema = z.string().max(MAX_COMMENT_CHARS);
export const ReviewActionSchema = z.enum(['APPROVE', 'REQUEST_CHANGES', 'COMMENT']);
export const NullableReviewResultSchema = ReviewResultSchema.nullable().refine(
  (result) => JSON.stringify(result).length <= MAX_REVIEW_RESULT_CHARS,
  'Review result is too large'
);
export const QuestionSchema = z.string().trim().min(1).max(10000);
export const ChatContextSchema = z.string().max(MAX_CHAT_CONTEXT_CHARS);

export const LabelSchema = z.string().min(1).max(100);
export const LabelsSchema = z.array(LabelSchema).min(1).max(100);
export const AssigneesSchema = z
  .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}(\[bot\])?$/, 'Invalid GitHub login'))
  .min(1)
  .max(10);

export const RepositoryIdSchema = z.string().min(1).max(201);
export const RepositoryInputSchema = z.object({
  owner: OwnerSchema,
  name: RepoNameSchema,
  lastSyncedAt: z.string().max(40).optional(),
});

/** Returns the normalised URL when it may be opened in the browser, otherwise null. */
export function toSafeExternalUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_URL_CHARS) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  return url.href;
}

/** True when a page URL is the app itself. Hash and query are ignored, since the UI routes with them. */
export function isAppUrl(value: string, appUrl: string): boolean {
  try {
    const url = new URL(value);
    const app = new URL(appUrl);
    if (url.protocol !== app.protocol || url.host !== app.host) return false;
    return app.protocol === 'file:' ? url.pathname === app.pathname : true;
  } catch {
    return false;
  }
}
