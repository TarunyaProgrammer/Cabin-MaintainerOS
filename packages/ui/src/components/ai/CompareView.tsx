import React, { useMemo } from 'react';
import { RECOMMENDATION_LABELS, TOOL_LABELS, type ToolReview } from '../../lib/ai';
import { compareFindings, type ComparedFinding } from '../../lib/compare';
import { FindingCard, FindingText, MinorNotes } from './FindingCard';

export const CompareView: React.FC<{ reviews: ToolReview[] }> = ({ reviews }) => {
  const findings = useMemo(() => compareFindings(reviews), [reviews]);
  const agreedCount = findings.filter((f) => f.agreed).length;

  const problems = findings.filter((finding) => finding.severity !== 'low');
  const notes = findings.filter((finding) => finding.severity === 'low');

  const card = (finding: ComparedFinding, i: number) => (
    <FindingCard
      key={i}
      severity={finding.severity}
      file={finding.file}
      line={finding.line}
      badge={
        <span className={finding.agreed ? 'text-zinc-900' : undefined}>
          {finding.agreed ? `Agreed by ${finding.reports.length} tools` : `Only ${TOOL_LABELS[finding.reports[0].tool]}`}
        </span>
      }
    >
      {finding.reports.map(({ tool, finding: report }) => (
        <div key={tool}>
          {finding.agreed && <p className="mb-0.5 text-xs text-zinc-600">{TOOL_LABELS[tool]}</p>}
          <FindingText finding={report} />
        </div>
      ))}
    </FindingCard>
  );

  return (
    <div className="space-y-5 select-text">
      <div className="space-y-2">
        <p className="text-[21px] leading-7 tracking-[-0.015em] text-zinc-900">
          {findings.length === 0 ? 'No tool reported a problem' : `${agreedCount} of ${findings.length} findings agreed`}
        </p>
        {findings.length > 0 && (
          <p className="max-w-[88ch] text-zinc-600">
            Agreed means that two or more tools reported the same place in a file. Check that they describe the same problem.
          </p>
        )}
        <ul className="space-y-0.5 text-xs text-zinc-600">
          {reviews.map(({ tool, result }) => (
            <li key={tool}>
              {TOOL_LABELS[tool]} suggests: {RECOMMENDATION_LABELS[result.estimatedApprovalRecommendation]} (risk{' '}
              {result.overallRisk}, confidence {result.confidence}%)
            </li>
          ))}
        </ul>
      </div>
      {problems.length > 0 && <ul className="divide-y divide-zinc-200 border-t border-zinc-200 pt-4">{problems.map(card)}</ul>}
      {notes.length > 0 && <MinorNotes count={notes.length}>{notes.map(card)}</MinorNotes>}
    </div>
  );
};
