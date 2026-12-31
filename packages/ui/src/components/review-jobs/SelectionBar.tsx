import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AiToolId, ReviewRequest } from '@cabin/shared';
import { MAX_JOBS_PER_BATCH } from '../../lib/review-jobs';
import { useReviewJobsStore } from '../../review-jobs-store';
import { useCabinStore } from '../../store';
import { ToolSelect } from '../ai/ToolSelect';

export const AiOffNote: React.FC = () => (
  <>
    AI review is off.{' '}
    <Link to="/settings" className="ui-focus rounded text-zinc-900 underline underline-offset-4">
      Choose a tool in Settings
    </Link>
  </>
);

/** Queues the reviews and shows the panel, whatever its last state was. */
export const startBatch = async (requests: ReviewRequest[], tool: AiToolId): Promise<boolean> => {
  const queued = await useReviewJobsStore.getState().queue(requests, { tool });
  if (queued) useReviewJobsStore.getState().setShrunk(false);
  return queued;
};

export const SelectionBar: React.FC<{ requests: ReviewRequest[]; onClear: () => void }> = ({ requests, onClear }) => {
  const defaultTool = useCabinStore((state) => state.settings.aiTool);
  const [picked, setPicked] = useState<AiToolId | null>(null);
  const [starting, setStarting] = useState(false);
  const count = requests.length;
  const tool = picked ?? defaultTool;
  const tooMany = count > MAX_JOBS_PER_BATCH;

  if (count === 0) return null;

  const start = async () => {
    if (!tool) return;
    setStarting(true);
    const queued = await startBatch(requests, tool);
    setStarting(false);
    if (queued) onClear();
  };

  return (
    <section
      aria-label="Selected pull requests"
      className="ui-popover ui-dialog sticky bottom-2 z-20 flex w-fit max-w-full flex-wrap items-center gap-3 !rounded-[26px] py-1.5 pl-1.5 pr-5"
    >
      {defaultTool && tool ? (
        <>
          <button type="button" disabled={starting || tooMany} onClick={() => void start()} className="ui-button-primary !py-2">
            Review {count} with AI
          </button>
          <ToolSelect label="AI tool for these reviews" value={tool} onChange={setPicked} />
          {tooMany && <p role="status">At most {MAX_JOBS_PER_BATCH} at a time</p>}
        </>
      ) : (
        <p className="py-2 pl-4 text-zinc-700">
          {count} selected. <AiOffNote />
        </p>
      )}
      <button type="button" onClick={onClear} className="ui-focus rounded text-zinc-800 underline-offset-4 hover:underline">
        Clear
      </button>
    </section>
  );
};
