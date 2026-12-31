import type { DiscussionSummary, ReviewItem } from '@cabin/shared';

export interface Discussion {
  reviews: ReviewItem[];
  questions: { author: string; body: string }[];
}

/** Reviews that say something, and comments with a question. An empty "commented" review only holds inline comments. */
export const readDiscussion = (summary: DiscussionSummary | null): Discussion => ({
  reviews: (summary?.reviewsList ?? []).filter((review) => review.body?.trim() || review.state !== 'COMMENTED'),
  questions: (summary?.questions ?? []).map((question) => {
    const [, author, body] = /^([^:\s]+):\s*([\s\S]*)$/.exec(question) ?? [null, '', question];
    return { author: author ?? '', body: body ?? question };
  }),
});
