import React from 'react';
import type { Finding, ReviewJob } from '@cabin/shared';
import { useNow } from '../../hooks';
import { RECOMMENDATION_LABELS, TOOL_LABELS, type AiRun } from '../../lib/ai';
import { relativeAge } from '../../lib/inbox';
import { fullVerdictText, isActive, statusText, verdictOf } from '../../lib/review-jobs';
import { useReviewJobsStore } from '../../review-jobs-store';
import { Markdown } from '../Markdown';
import { Ring } from '../review-jobs/JobIcon';
import { FindingCard, FindingText, MinorNotes } from './FindingCard';

const LiveLog: React.FC<{ jobId: string; title: string }> = ({ jobId, title }) => {
  const log = useReviewJobsStore((state) => state.logs[jobId]);
  if (!log) return null;
  return (
    <details>
      <summary className="ui-focus w-fit cursor-pointer rounded text-zinc-700">{title}</summary>
      <pre className="mt-2 max-h-80 select-text overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-zinc-900/[0.05] p-4 font-mono text-xs text-zinc-700">
        {log}
      </pre>
    </details>
  );
};

const Running: React.FC<{ job: ReviewJob }> = ({ job }) => {
  const now = useNow(1000);
  const cancel = useReviewJobsStore((state) => state.cancel);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <Ring spinning={job.state !== 'waiting'} />
        <p className="min-w-0 flex-1 tabular-nums text-zinc-900">
          {TOOL_LABELS[job.tool]}: {statusText(job, now)}
          <span className="block text-xs text-zinc-600">This can take a few minutes. It goes on when you leave this page.</span>
        </p>
        <button type="button" onClick={() => void cancel([job.id])} className="ui-button-secondary !px-4 !py-1.5">
          Cancel
        </button>
      </div>
      <LiveLog jobId={job.id} title="Live log" />
    </div>
  );
};

const Failed: React.FC<{ job: ReviewJob }> = ({ job }) => (
  <div className="space-y-3">
    <p role="alert" className="select-text break-words text-rose-700">
      {TOOL_LABELS[job.tool]} could not review this: {job.error ?? 'unknown error'}
    </p>
    <LiveLog jobId={job.id} title="Log" />
  </div>
);

/** One tool's review: its progress or error, then its last result. */
export const ToolResult: React.FC<{ run: AiRun }> = ({ run: { job, reviewed } }) => {
  const now = useNow();
  const result = reviewed?.result;
  const problems = result ? [...result.highSeverityFindings, ...result.mediumSeverityFindings] : [];
  const notes = result?.lowSeverityFindings ?? [];
  const card = (finding: Finding, i: number) => (
    <FindingCard key={i} severity={finding.severity} file={finding.file} line={finding.line}>
      <FindingText finding={finding} />
    </FindingCard>
  );
  const unfinished = isActive(job);

  return (
    <div className="space-y-5">
      {unfinished && <Running job={job} />}
      {job.state === 'failed' && <Failed job={job} />}
      {result && reviewed && (
        <div className={`space-y-5 select-text ${job !== reviewed ? 'border-t border-zinc-200 pt-5' : ''}`}>
          <div className="space-y-2">
            {job !== reviewed && <p className="text-xs text-zinc-600">Earlier result</p>}
            <p className="text-[21px] leading-7 tracking-[-0.015em] text-zinc-900">{fullVerdictText(result)}</p>
            {reviewed.outdated && (
              <p className="text-amber-700">New commits arrived after this review. Run it again to cover them.</p>
            )}
            <div className="max-w-[88ch]">
              <Markdown>{result.summary}</Markdown>
            </div>
            {verdictOf(result) === 'good' && <p className="text-zinc-600">A tool can miss things. Read the changes before you approve.</p>}
            <p className="text-xs text-zinc-600">
              {TOOL_LABELS[reviewed.tool]} suggests: {RECOMMENDATION_LABELS[result.estimatedApprovalRecommendation]} (risk{' '}
              {result.overallRisk}, confidence {result.confidence}%)
              {reviewed.headSha && (
                <>
                  , commit <span className="font-mono">{reviewed.headSha.slice(0, 7)}</span>
                </>
              )}
              {reviewed.finishedAt && `, ${relativeAge(reviewed.finishedAt, now)}`}
            </p>
          </div>
          {problems.length > 0 && (
            <ul className="divide-y divide-zinc-200 border-t border-zinc-200 pt-4">{problems.map(card)}</ul>
          )}
          {notes.length > 0 && <MinorNotes count={notes.length}>{notes.map(card)}</MinorNotes>}
        </div>
      )}
    </div>
  );
};
