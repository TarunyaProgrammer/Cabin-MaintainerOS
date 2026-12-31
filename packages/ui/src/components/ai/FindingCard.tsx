import React from 'react';
import type { Finding } from '@cabin/shared';
import { Markdown } from '../Markdown';

const SEVERITY_STYLE: Record<Finding['severity'], string> = {
  high: 'bg-rose-50/50 border-rose-200 text-rose-700',
  medium: 'bg-amber-50/50 border-amber-200 text-amber-700',
  low: 'bg-zinc-50 border-zinc-200 text-zinc-500',
};

interface FindingCardProps {
  severity: Finding['severity'];
  file: string;
  line?: number | null;
  badge?: React.ReactNode;
  children: React.ReactNode;
}

export const FindingCard: React.FC<FindingCardProps> = ({ severity, file, line, badge, children }) => (
  <li className={`border p-4 rounded-2xl space-y-2 ${SEVERITY_STYLE[severity]}`}>
    <div className="flex flex-wrap justify-between items-center gap-2 text-[11px] font-bold">
      <span className="capitalize">{severity} severity</span>
      {badge}
      <span className="font-mono font-medium break-all">{file}{line ? `:${line}` : ''}</span>
    </div>
    {children}
  </li>
);

export const FindingText: React.FC<{ finding: Finding }> = ({ finding }) => (
  <div className="text-xs text-zinc-800 leading-relaxed space-y-2">
    <Markdown>{finding.description}</Markdown>
    {finding.suggestion && (
      <div className="text-zinc-600">
        <span className="font-semibold">Suggestion:</span>
        <Markdown>{finding.suggestion}</Markdown>
      </div>
    )}
    {finding.codeSnippet && (
      <pre className="text-[11px] bg-white p-3 border border-zinc-200 rounded-xl font-mono text-zinc-600 overflow-x-auto">
        {finding.codeSnippet}
      </pre>
    )}
  </div>
);
