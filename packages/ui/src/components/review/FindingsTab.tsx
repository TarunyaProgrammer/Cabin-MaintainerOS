import React, { useMemo } from 'react';
import type { AiToolId } from '@cabin/shared';
import { finishedReviews, TOOL_IDS, TOOL_LABELS, type AiRuns, type AiView } from '../../lib/ai';
import { isActive } from '../../lib/review-jobs';
import { ChatPanel } from '../ai/ChatPanel';
import { CompareView } from '../ai/CompareView';
import { ToolResult } from '../ai/ToolResult';

interface FindingsTabProps {
  runs: AiRuns;
  view: AiView | null;
  onViewChange: (view: AiView) => void;
  defaultTool: AiToolId | null;
  buildChatContext: () => string;
}

export const FindingsTab: React.FC<FindingsTabProps> = ({ runs, view, onViewChange, defaultTool, buildChatContext }) => {
  const reviews = useMemo(() => finishedReviews(runs), [runs]);
  const views: AiView[] = [...TOOL_IDS.filter((id) => runs[id]), ...(reviews.length > 1 ? (['compare'] as const) : [])];
  const run = view && view !== 'compare' ? runs[view] : undefined;

  return (
    <div className="space-y-5">
      {views.length === 0 && (
        <p className="max-w-[60ch] text-zinc-700">
          {defaultTool
            ? 'The tool reads the diff and lists what it finds. Nothing is sent to GitHub until you submit a decision.'
            : 'No review yet.'}
        </p>
      )}
      {views.length > 1 && (
        <div role="group" aria-label="Review results" className="ui-segmented">
          {views.map((option) => (
            <button key={option} type="button" aria-pressed={view === option} onClick={() => onViewChange(option)}>
              {option === 'compare' ? 'Compare' : TOOL_LABELS[option]}
              {option !== 'compare' && isActive(runs[option]!.job) && ' (running)'}
            </button>
          ))}
        </div>
      )}

      {view === 'compare' && <CompareView reviews={reviews} />}
      {run && <ToolResult key={run.job.tool} run={run} />}

      {defaultTool && <ChatPanel defaultTool={defaultTool} buildContext={buildChatContext} />}
    </div>
  );
};
