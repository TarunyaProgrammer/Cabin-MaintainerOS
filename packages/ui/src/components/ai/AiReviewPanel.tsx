import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AiToolId, PullRequest } from '@cabin/shared';
import { Cpu } from 'lucide-react';
import { useAiStore } from '../../ai-store';
import { finishedReviews, TOOL_IDS, TOOL_LABELS, type AiRuns, type AiView } from '../../lib/ai';
import { CompareView } from './CompareView';
import { ToolResult } from './ToolResult';
import { ToolSelect } from './ToolSelect';

interface AiReviewPanelProps {
  pullRequest: PullRequest;
  runs: AiRuns;
  view: AiView | null;
  onViewChange: (view: AiView) => void;
  defaultTool: AiToolId | null;
}

export const AiReviewPanel: React.FC<AiReviewPanelProps> = ({ pullRequest, runs, view, onViewChange, defaultTool }) => {
  const { tools, detectTools, runReview } = useAiStore();
  const [picked, setPicked] = useState<AiToolId | null>(null);
  const reviews = useMemo(() => finishedReviews(runs), [runs]);

  useEffect(() => {
    if (defaultTool && tools.length === 0) detectTools();
  }, [defaultTool]);

  const tool = picked ?? defaultTool;
  const tabs: AiView[] = [...TOOL_IDS.filter((id) => runs[id]), ...(reviews.length > 1 ? (['compare'] as const) : [])];

  return (
    <div className="space-y-5">
      {tool && defaultTool ? (
        <div className="flex flex-wrap items-center gap-2">
          <ToolSelect label="AI tool for this review" value={tool} onChange={setPicked} />
          <button
            disabled={runs[tool]?.status === 'running'}
            onClick={() => {
              onViewChange(tool);
              runReview(pullRequest, tool);
            }}
            className="ui-button-primary flex items-center gap-1.5 px-4 py-2 text-xs font-bold disabled:opacity-40"
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>{runs[tool]?.result ? 'Run again' : tabs.length > 0 ? 'Get a second opinion' : 'Run AI review'}</span>
          </button>
        </div>
      ) : (
        <p className="text-xs text-zinc-600">
          AI review is off. <Link to="/settings" className="font-semibold text-brandGreen underline">Choose a tool in Settings</Link> to use it.
        </p>
      )}

      {tabs.length === 0 && defaultTool && (
        <p className="text-xs text-zinc-500 leading-relaxed">
          The tool gets the diff of this pull request and returns findings. Nothing is sent to GitHub until you submit a decision.
        </p>
      )}

      {tabs.length > 1 && (
        <div role="group" aria-label="Review results" className="flex flex-wrap bg-zinc-100 p-1 rounded-xl text-xs font-semibold border border-zinc-200/50">
          {tabs.map((tab) => (
            <button
              key={tab}
              aria-pressed={view === tab}
              onClick={() => onViewChange(tab)}
              className={`flex-1 py-2 px-3 rounded-lg transition-colors ${
                view === tab ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              {tab === 'compare' ? 'Compare' : TOOL_LABELS[tab]}
              {tab !== 'compare' && runs[tab]?.status === 'running' && ' (running)'}
            </button>
          ))}
        </div>
      )}

      {view === 'compare' && <CompareView reviews={reviews} />}
      {view && view !== 'compare' && runs[view] && <ToolResult pullRequest={pullRequest} tool={view} run={runs[view]} />}
    </div>
  );
};
