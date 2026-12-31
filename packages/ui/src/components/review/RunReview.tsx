import React, { useState } from 'react';
import type { AiToolId } from '@cabin/shared';
import type { AiRuns } from '../../lib/ai';
import { isActive } from '../../lib/review-jobs';
import { ToolSelect } from '../ai/ToolSelect';
import { AiOffNote } from '../review-jobs/SelectionBar';

interface RunReviewProps {
  runs: AiRuns;
  /** Null when AI is off. */
  defaultTool: AiToolId | null;
  onRun: (tool: AiToolId) => Promise<void>;
}

/** The tool picker with "Review with AI", "Run again" or "Get a second opinion". */
export const RunReview: React.FC<RunReviewProps> = ({ runs, defaultTool, onRun }) => {
  const [picked, setPicked] = useState<AiToolId | null>(null);
  const [starting, setStarting] = useState(false);
  const tool = picked ?? defaultTool;

  if (!defaultTool || !tool) {
    return (
      <p className="text-zinc-700">
        <AiOffNote />
      </p>
    );
  }

  const first = Object.keys(runs).length === 0;
  const run = runs[tool];
  return (
    <div className="flex items-center gap-2">
      <ToolSelect label="AI tool for this review" value={tool} onChange={setPicked} />
      <button
        type="button"
        disabled={starting || (run && isActive(run.job))}
        onClick={() => {
          setStarting(true);
          void onRun(tool).finally(() => setStarting(false));
        }}
        className={`${first ? 'ui-button-primary' : 'ui-button-secondary'} whitespace-nowrap !py-2`}
      >
        {first ? 'Review with AI' : run ? (run.job.state === 'failed' ? 'Try again' : 'Run again') : 'Get a second opinion'}
      </button>
    </div>
  );
};
