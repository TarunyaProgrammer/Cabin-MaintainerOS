import React from 'react';
import type { PullRequest, RepositoryContext } from '@cabin/shared';
import { Markdown } from '../Markdown';

interface DescriptionTabProps {
  pullRequest: PullRequest;
  context: RepositoryContext | null;
}

export const DescriptionTab: React.FC<DescriptionTabProps> = ({ pullRequest, context }) => {
  const rules = context?.repoRules ?? [];
  const template = context?.prTemplate;
  return (
    <div className="space-y-6">
      {pullRequest.description?.trim() ? (
        <div className="max-w-[80ch] break-words">
          <Markdown>{pullRequest.description}</Markdown>
        </div>
      ) : (
        <p className="text-zinc-600">{pullRequest.author} wrote no description.</p>
      )}
      {(rules.length > 0 || template) && (
        <details className="border-t border-zinc-200 pt-4">
          <summary className="ui-focus w-fit cursor-pointer rounded text-zinc-900">Repository guidelines</summary>
          <div className="mt-3 space-y-4 select-text">
            {rules.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-zinc-700">
                {rules.map((rule, i) => (
                  <li key={i}>{rule}</li>
                ))}
              </ul>
            )}
            {template && (
              <div>
                <h3 className="mb-1.5 text-zinc-700">Pull request template</h3>
                <pre className="overflow-x-auto whitespace-pre-wrap rounded-xl bg-zinc-900/[0.05] p-4 font-mono text-xs text-zinc-700">
                  {template.trim()}
                </pre>
              </div>
            )}
          </div>
        </details>
      )}
    </div>
  );
};
