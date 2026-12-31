import React from 'react';
import type { AiToolId, PullRequest } from '@cabin/shared';
import { RefreshCw } from 'lucide-react';
import { useAiStore } from '../../ai-store';
import { isOutdated, TOOL_LABELS, type AiRun } from '../../lib/ai';
import { allFindings } from '../../lib/compare';
import { Markdown } from '../Markdown';
import { FindingCard, FindingText } from './FindingCard';

export const RECOMMENDATION_LABELS = {
  approve: 'approve',
  request_changes: 'request changes',
  comment: 'comment only',
  needs_manual_review: 'review by hand',
} as const;

/** One tool's run: its live log, error or findings. */
export const ToolResult: React.FC<{ pullRequest: PullRequest; tool: AiToolId; run: AiRun }> = ({ pullRequest, tool, run }) => {
  const cancelReview = useAiStore((state) => state.cancelReview);

  if (run.status === 'running') {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3 text-xs text-zinc-600">
          <span role="status" className="flex items-center gap-2">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            {TOOL_LABELS[tool]} is reviewing. This can take a few minutes.
          </span>
          <button onClick={() => cancelReview(pullRequest, tool)} className="ui-button-secondary px-3 py-1.5">Cancel</button>
        </div>
        <pre className="bg-slate-50 p-4 border border-slate-200 rounded-2xl text-[11px] font-mono text-slate-600 leading-relaxed select-text whitespace-pre-wrap break-words">
          {run.logs}
        </pre>
      </div>
    );
  }

  const { result } = run;
  const findings = result ? allFindings({ result }) : [];
  return (
    <div className="space-y-5 select-text">
      {run.status === 'failed' && (
        <p role="alert" className="text-xs text-rose-700 leading-relaxed break-words">
          {TOOL_LABELS[tool]} review failed: {run.error}
          {result && ' The earlier result is shown below.'}
        </p>
      )}
      {run.status === 'cancelled' && (
        <p role="status" className="text-xs text-zinc-600">
          The review was cancelled.{result && ' The earlier result is shown below.'}
        </p>
      )}
      {result && (
        <>
          {isOutdated(run, pullRequest) && (
            <p className="text-xs text-amber-700">
              The pull request changed after this review started. Run it again to cover new commits.
            </p>
          )}
          <p className="text-xs text-zinc-600">
            Risk: <strong>{result.overallRisk}</strong> · Confidence: <strong>{result.confidence}%</strong> · Suggests:{' '}
            <strong>{RECOMMENDATION_LABELS[result.estimatedApprovalRecommendation]}</strong>
          </p>
          <Markdown>{result.summary}</Markdown>
          {findings.length === 0 ? (
            <p className="text-xs text-zinc-500">No problems reported.</p>
          ) : (
            <ul className="space-y-3">
              {findings.map((finding, i) => (
                <FindingCard key={i} severity={finding.severity} file={finding.file} line={finding.line}>
                  <FindingText finding={finding} />
                </FindingCard>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
};
