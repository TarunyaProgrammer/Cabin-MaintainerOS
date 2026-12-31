import React from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import type { RowResult } from '../../inbox-store';
import { repositoryName } from '../../lib/inbox';

interface ResultMessageProps {
  result: RowResult;
  /** Names the pull request, for results shown away from their row. */
  withTitle?: boolean;
  onDismiss: () => void;
}

export const ResultMessage: React.FC<ResultMessageProps> = ({ result, withTitle, onDismiss }) => {
  const name = `${repositoryName(result.ref)} #${result.ref.number}`;
  const Icon = result.ok ? CheckCircle2 : AlertCircle;
  return (
    <div className={`flex items-start gap-2 text-xs leading-relaxed ${result.ok ? 'text-emerald-800' : 'text-rose-800'}`}>
      <Icon className="h-4 w-4 shrink-0 mt-px" aria-hidden />
      <p className="min-w-0 flex-1 break-words select-text">
        {withTitle && (
          <span className="font-semibold">
            {name} <bdi>{result.title}</bdi>:{' '}
          </span>
        )}
        {result.message}
      </p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={`Dismiss the message for ${name}`}
        className="ui-focus shrink-0 rounded p-0.5 hover:bg-slate-900/5"
      >
        <X className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
};
