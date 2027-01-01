import React, { useMemo } from 'react';
import { RECOMMENDATION_LABELS, TOOL_LABELS, type ToolReview } from '../../lib/ai';
import { compareFindings, type ComparedFinding } from '../../lib/compare';
import { isUnsure, missingPoints } from '../../lib/review-jobs';
import { FindingCard, FindingGroups, FindingText, MissingList } from './FindingCard';

export const CompareView: React.FC<{ reviews: ToolReview[] }> = ({ reviews }) => {
  const findings = useMemo(() => compareFindings(reviews), [reviews]);
  const agreedCount = findings.filter((f) => f.agreed).length;

  const card = (finding: ComparedFinding, i: number) => (
    <FindingCard
      key={i}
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
              {TOOL_LABELS[tool]} suggests: {RECOMMENDATION_LABELS[result.estimatedApprovalRecommendation]}
            </li>
          ))}
        </ul>
      </div>
      {reviews.map(({ tool, result }) => (
        <MissingList key={tool} missing={missingPoints(result)} by={TOOL_LABELS[tool]} />
      ))}
      <FindingGroups
        findings={findings}
        isUnsure={({ reports }) => reports.some(({ finding }) => isUnsure(finding))}
        card={card}
      />
    </div>
  );
};
