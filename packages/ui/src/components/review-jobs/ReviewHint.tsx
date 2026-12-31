import React, { useMemo } from 'react';
import type { ItemRef } from '@cabin/shared';
import { rowReview } from '../../lib/review-jobs';
import { useReviewJobsStore } from '../../review-jobs-store';
import { Ring } from './JobIcon';

/** What the AI said about a pull request, or that it is still reading. */
export const ReviewHint: React.FC<{ item: ItemRef; headSha?: string }> = ({ item, headSha }) => {
  const jobs = useReviewJobsStore((state) => state.jobs);
  const review = useMemo(() => rowReview(jobs, item, headSha), [jobs, item, headSha]);
  if (!review) return null;
  if (review.state === 'running') {
    return (
      <span title="AI review in progress" className="inline-flex items-center">
        <Ring spinning className="h-3.5 w-3.5" />
        <span className="sr-only">AI review in progress</span>
      </span>
    );
  }
  return (
    <span className={review.outdated ? '' : 'text-zinc-900'}>
      {review.text}
      {review.outdated && ', new commits since'}
    </span>
  );
};
