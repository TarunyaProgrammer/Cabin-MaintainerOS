import React from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { InboxItem } from '@cabin/shared';
import { MAX_JOBS_PER_BATCH, needsReview } from '../../lib/review-jobs';
import { toReviewRequest } from '../../lib/inbox';
import { useReviewJobsStore } from '../../review-jobs-store';
import { useCabinStore } from '../../store';
import { Popover } from '../ui/Popover';
import { AiOffNote, startBatch } from './SelectionBar';

export const ReviewAllMenu: React.FC<{ items: InboxItem[] }> = ({ items }) => {
  const jobs = useReviewJobsStore((state) => state.jobs);
  const tool = useCabinStore((state) => state.settings.aiTool);
  const open = tool ? items.filter((item) => needsReview(jobs, item, tool, item.headSha)) : [];
  const batch = open.slice(0, MAX_JOBS_PER_BATCH);

  return (
    <Popover
      label="Actions for the Review section"
      align="start"
      width={264}
      kind={tool ? 'menu' : 'dialog'}
      trigger={(props) => (
        <button type="button" {...props} aria-label="Actions for the Review section" title="Actions" className="ui-icon-button">
          <MoreHorizontal className="h-4 w-4" strokeWidth={1.4} aria-hidden />
        </button>
      )}
    >
      {(close) =>
        tool ? (
          <button
            type="button"
            role="menuitem"
            disabled={batch.length === 0}
            onClick={() => {
              close();
              void startBatch(batch.map(toReviewRequest), tool);
            }}
            className="ui-menu-item justify-between"
          >
            {batch.length === 0
              ? 'All reviewed or in progress'
              : batch.length < open.length
              ? `Review the first ${batch.length} with AI`
              : 'Review all with AI'}
            {batch.length > 0 && <span className="text-xs tabular-nums text-zinc-600">{open.length}</span>}
          </button>
        ) : (
          <p className="px-3 py-2 text-zinc-700">
            <AiOffNote />
          </p>
        )
      }
    </Popover>
  );
};
