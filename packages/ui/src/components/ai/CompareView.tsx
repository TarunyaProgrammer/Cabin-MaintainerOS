import React, { useMemo } from 'react';
import { TOOL_LABELS, type ToolReview } from '../../lib/ai';
import { compareFindings } from '../../lib/compare';
import { FindingCard, FindingText } from './FindingCard';
import { RECOMMENDATION_LABELS } from './ToolResult';

export const CompareView: React.FC<{ reviews: ToolReview[] }> = ({ reviews }) => {
  const findings = useMemo(() => compareFindings(reviews), [reviews]);
  const agreedCount = findings.filter((f) => f.agreed).length;

  return (
    <div className="space-y-5 select-text">
      <ul className="space-y-1 text-xs text-zinc-600">
        {reviews.map(({ tool, result }) => (
          <li key={tool}>
            <strong>{TOOL_LABELS[tool]}</strong> suggests: {RECOMMENDATION_LABELS[result.estimatedApprovalRecommendation]}
            {' '}(risk {result.overallRisk}, confidence {result.confidence}%)
          </li>
        ))}
      </ul>
      <p className="text-xs text-zinc-600 leading-relaxed">
        {agreedCount} of {findings.length} findings are agreed, which means two or more tools reported the same place in a
        file. Check that they describe the same problem.
      </p>
      <ul className="space-y-3">
        {findings.map((finding, i) => (
          <FindingCard
            key={i}
            severity={finding.severity}
            file={finding.file}
            line={finding.line}
            badge={
              <span className={finding.agreed ? 'text-emerald-700' : 'text-zinc-500'}>
                {finding.agreed ? `Agreed by ${finding.reports.length} tools` : `Only ${TOOL_LABELS[finding.reports[0].tool]}`}
              </span>
            }
          >
            {finding.reports.map(({ tool, finding: report }) => (
              <div key={tool} className="space-y-1">
                {finding.agreed && <p className="text-[11px] font-semibold text-zinc-600">{TOOL_LABELS[tool]}</p>}
                <FindingText finding={report} />
              </div>
            ))}
          </FindingCard>
        ))}
      </ul>
    </div>
  );
};
