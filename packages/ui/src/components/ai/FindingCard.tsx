import React from 'react';
import type { Finding } from '@cabin/shared';
import { plural } from '../../lib/review-jobs';
import { Markdown } from '../Markdown';

const SEVERITY: Record<Finding['severity'], { name: string; style: string }> = {
  high: { name: 'High', style: 'border-ink bg-ink text-onInk' },
  medium: { name: 'Medium', style: 'border-zinc-600 text-zinc-900' },
  low: { name: 'Low', style: 'border-zinc-300 text-zinc-600' },
};

interface FindingCardProps {
  severity: Finding['severity'];
  file: string;
  line?: number | null;
  badge?: React.ReactNode;
  children: React.ReactNode;
}

/** One entry of a list with dividers. */
export const FindingCard: React.FC<FindingCardProps> = ({ severity, file, line, badge, children }) => (
  <li className="space-y-2 py-4 first:pt-0 last:pb-0">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span className={`rounded-full border px-2.5 leading-5 ${SEVERITY[severity].style}`}>
        {SEVERITY[severity].name}
        <span className="sr-only"> severity</span>
      </span>
      <span className="min-w-0 break-all font-mono text-zinc-700">
        {file}
        {line ? `:${line}` : ''}
      </span>
      {badge && <span className="ml-auto text-zinc-600">{badge}</span>}
    </div>
    {children}
  </li>
);

export const FindingText: React.FC<{ finding: Finding }> = ({ finding }) => (
  <div className="max-w-[88ch] space-y-1.5 text-zinc-900">
    <Markdown>{finding.description}</Markdown>
    {finding.suggestion && (
      <div className="border-l border-zinc-400 pl-3">
        <span className="sr-only">Suggestion:</span>
        <Markdown>{finding.suggestion}</Markdown>
      </div>
    )}
    {finding.codeSnippet && (
      <pre className="overflow-x-auto rounded-xl bg-zinc-900/[0.05] p-3 font-mono text-xs text-zinc-700">{finding.codeSnippet}</pre>
    )}
  </div>
);

/** Low findings, closed until someone wants them. */
export const MinorNotes: React.FC<{ count: number; children: React.ReactNode }> = ({ count, children }) => (
  <details className="border-t border-zinc-200 pt-4">
    <summary className="ui-focus w-fit cursor-pointer rounded text-zinc-900">{plural(count, 'minor note')}</summary>
    <ul className="mt-4 divide-y divide-zinc-200">{children}</ul>
  </details>
);
