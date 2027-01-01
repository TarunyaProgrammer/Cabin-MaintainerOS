import React, { useId } from 'react';
import type { Finding } from '@cabin/shared';
import { Markdown } from '../Markdown';

export const Quote: React.FC<{ code: string; plain?: boolean }> = ({ code, plain }) => (
  <pre className={`select-text overflow-x-auto font-mono text-xs text-zinc-800 ${plain ? '' : 'rounded-xl bg-zinc-900/[0.05] px-3.5 py-2.5'}`}>
    {code}
  </pre>
);

interface FindingCardProps {
  file: string;
  line?: number | null;
  badge?: React.ReactNode;
  children: React.ReactNode;
}

/** One entry of a list with dividers. */
export const FindingCard: React.FC<FindingCardProps> = ({ file, line, badge, children }) => (
  <li className="space-y-2 py-4 first:pt-0 last:pb-0">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span className="min-w-0 break-all font-mono text-zinc-700">
        {file}
        {line ? `:${line}` : ''}
      </span>
      {badge && <span className="ml-auto text-zinc-600">{badge}</span>}
    </div>
    {children}
  </li>
);

/** The problem, what goes wrong, the code it is about, and the fix. */
export const FindingText: React.FC<{ finding: Finding }> = ({ finding }) => {
  const code = finding.quote ?? finding.codeSnippet;
  return (
    <div className="max-w-[88ch] space-y-1.5">
      <div className="[&_.markdown-content]:text-zinc-900">
        <Markdown>{finding.description}</Markdown>
      </div>
      {finding.consequence && <Markdown>{finding.consequence}</Markdown>}
      {code && <Quote code={code} />}
      {finding.suggestion && (
        <div className="flex gap-3 pt-1">
          <span className="shrink-0 leading-relaxed text-zinc-600">Fix</span>
          <div className="min-w-0">
            <Markdown>{finding.suggestion}</Markdown>
          </div>
        </div>
      )}
    </div>
  );
};

/** What the linked issue asks for and the change does not do. */
export const MissingList: React.FC<{ missing: string[]; by?: string }> = ({ missing, by }) => {
  const id = useId();
  if (missing.length === 0) return null;
  return (
    <section aria-labelledby={id} className="border-t border-zinc-200 pt-4">
      <h3 id={id} className="mb-2 text-[15px] text-zinc-900">
        Still missing <span className="text-xs text-zinc-600">from the linked issue{by && `, says ${by}`}</span>
      </h3>
      <ul className="max-w-[88ch] list-disc space-y-1 pl-5 marker:text-zinc-400 [&_.markdown-content]:text-zinc-900">
        {missing.map((point, i) => (
          <li key={i}>
            <Markdown>{point}</Markdown>
          </li>
        ))}
      </ul>
    </section>
  );
};

interface FindingGroupsProps<T extends { severity: Finding['severity'] }> {
  findings: T[];
  isUnsure: (finding: T) => boolean;
  card: (finding: T, index: number) => React.ReactNode;
}

/** Findings by what they mean for the merge. Points that nobody confirmed stay closed until someone wants them. */
export const FindingGroups = <T extends { severity: Finding['severity'] }>({ findings, isUnsure, card }: FindingGroupsProps<T>) => {
  const low = findings.filter(({ severity }) => severity === 'low');
  const open = [
    { title: 'Blocks merging', items: findings.filter(({ severity }) => severity === 'high') },
    { title: 'Should be fixed', items: findings.filter(({ severity }) => severity === 'medium') },
  ];
  const closed = [
    {
      title: 'Check first',
      reason: 'The tool could not see all the code these depend on, so they may be wrong.',
      items: low.filter(isUnsure),
    },
    { title: 'Minor notes', reason: null, items: low.filter((finding) => !isUnsure(finding)) },
  ];
  return (
    <>
      {open.map(
        ({ title, items }) =>
          items.length > 0 && (
            <section key={title} aria-label={title} className="border-t border-zinc-200 pt-4">
              <h3 className="mb-3 text-[15px] text-zinc-900">
                {title} <span className="text-xs tabular-nums text-zinc-600">{items.length}</span>
              </h3>
              <ul className="divide-y divide-zinc-200">{items.map(card)}</ul>
            </section>
          )
      )}
      {closed.map(
        ({ title, reason, items }) =>
          items.length > 0 && (
            <details key={title} className="border-t border-zinc-200 pt-4">
              <summary className="ui-focus w-fit cursor-pointer rounded text-[15px] text-zinc-900">
                {title} <span className="text-xs tabular-nums text-zinc-600">{items.length}</span>
              </summary>
              {reason && <p className="mt-2 text-zinc-600">{reason}</p>}
              <ul className="mt-4 divide-y divide-zinc-200">{items.map(card)}</ul>
            </details>
          )
      )}
    </>
  );
};
