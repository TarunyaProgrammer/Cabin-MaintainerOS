import React, { useEffect, useState } from 'react';
import { Check, CircleDashed, Minus, X, type LucideIcon } from 'lucide-react';
import type { CheckStatus, PullRequest } from '@cabin/shared';
import { errorMessage } from '../../lib/errors';
import { useCabinStore } from '../../store';
import type { Chore } from './chores';

const DEFAULT_LABELS = [
  'bug', 'enhancement', 'documentation', 'duplicate', 'wontfix',
  'good first issue', 'help wanted', 'invalid', 'dependencies', 'question',
];

const STATUS_ICONS: Record<CheckStatus, LucideIcon> = { passed: Check, failed: X, pending: CircleDashed, unknown: Minus };
const CI: Record<CheckStatus, string> = {
  passed: 'Checks passed',
  failed: 'Checks failed',
  pending: 'Checks not finished',
  unknown: 'No check results',
};
const CONFLICTS: Record<CheckStatus, string> = {
  passed: 'No conflicts',
  failed: 'Merge conflicts',
  pending: 'Looking for conflicts',
  unknown: 'Conflicts unknown',
};
const SIGN_OFF: Record<CheckStatus, string> = {
  passed: 'Commits signed off',
  failed: 'Sign-off missing',
  pending: 'Checking sign-off',
  unknown: 'Sign-off unknown',
};

const Fact: React.FC<{ status: CheckStatus; text: string; children?: React.ReactNode }> = ({ status, text, children }) => {
  const Icon = STATUS_ICONS[status];
  return (
    <li className={`flex min-h-8 items-center gap-2.5 ${status === 'failed' ? 'text-rose-700' : 'text-zinc-800'}`}>
      <Icon className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden />
      <span className="min-w-0 flex-1">{text}</span>
      {children}
    </li>
  );
};

const LINK = 'ui-focus shrink-0 rounded text-zinc-900 underline underline-offset-4';

interface TagListProps {
  title: string;
  singular: string;
  empty: string;
  values: string[];
  options: string[];
  onAdd: (value: string) => void;
  onRemove: (value: string) => void;
}

const TagList: React.FC<TagListProps> = ({ title, singular, empty, values, options, onAdd, onRemove }) => (
  <section aria-label={title}>
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <h2 className="text-[15px] text-zinc-900">{title}</h2>
      <select
        aria-label={`Add ${singular}`}
        value=""
        onChange={(event) => event.target.value && onAdd(event.target.value)}
        className="ui-focus w-12 cursor-pointer appearance-none rounded bg-transparent text-right text-zinc-900 underline underline-offset-4 [text-align-last:right]"
      >
        <option value="" disabled>
          Add
        </option>
        {options
          .filter((option) => !values.includes(option))
          .map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
      </select>
    </div>
    {values.length === 0 ? (
      <p className="text-zinc-600">{empty}</p>
    ) : (
      <ul className="flex flex-wrap gap-1.5">
        {values.map((value) => (
          <li key={value} className="inline-flex min-w-0 items-center gap-1 rounded-full border border-zinc-400 pl-2.5 pr-1 text-xs leading-6 text-zinc-800">
            <span className="truncate">{value}</span>
            <button
              type="button"
              onClick={() => onRemove(value)}
              aria-label={`Remove ${singular} ${value}`}
              className="ui-focus shrink-0 rounded-full p-0.5 text-zinc-600 hover:bg-zinc-900/10 hover:text-zinc-900"
            >
              <X className="h-3 w-3" strokeWidth={1.5} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    )}
  </section>
);

interface SideColumnProps {
  pullRequest: PullRequest;
  chores: Chore[];
  onShowChecks: () => void;
}

export const SideColumn: React.FC<SideColumnProps> = ({ pullRequest, chores, onShowChecks }) => {
  const { addLabels, removeLabel, addAssignees, removeAssignees } = useCabinStore.getState();
  const [error, setError] = useState<string | null>(null);
  const [repoLabels, setRepoLabels] = useState<string[]>([]);
  const [repoAssignees, setRepoAssignees] = useState<string[]>([]);
  const { repoOwner, repoName, author } = pullRequest;

  useEffect(() => {
    window.electronAPI.getRepoLabels(repoOwner, repoName).then(setRepoLabels).catch(console.error);
    window.electronAPI.getRepoAssignees(repoOwner, repoName).then(setRepoAssignees).catch(console.error);
  }, [repoOwner, repoName]);

  const change = async (request: Promise<void>) => {
    setError(null);
    try {
      await request;
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const ask = (kind: Chore['kind']) => {
    const chore = chores.find((entry) => entry.kind === kind);
    return (
      chore && (
        <button type="button" onClick={chore.open} aria-label={chore.label} className={LINK}>
          {chore.asked ? 'Ask again' : 'Ask'}
        </button>
      )
    );
  };

  return (
    <aside className="space-y-6 pt-1">
      <section aria-label="Status">
        <h2 className="mb-1 text-[15px] text-zinc-900">Status</h2>
        <ul>
          <Fact status={pullRequest.ciStatus} text={CI[pullRequest.ciStatus]}>
            {pullRequest.ciStatus === 'failed' && (
              <button type="button" onClick={onShowChecks} className={LINK}>
                Show
              </button>
            )}
          </Fact>
          <Fact status={pullRequest.mergeConflictStatus} text={CONFLICTS[pullRequest.mergeConflictStatus]}>
            {ask('conflicts')}
          </Fact>
          <Fact status={pullRequest.dcoStatus} text={SIGN_OFF[pullRequest.dcoStatus]}>
            {ask('sign-off')}
          </Fact>
        </ul>
      </section>
      {error && (
        <p role="alert" className="select-text break-words text-rose-700">
          Not changed: {error}
        </p>
      )}
      <TagList
        title="Labels"
        singular="label"
        empty="None"
        values={pullRequest.labels}
        options={[...new Set([...repoLabels, ...DEFAULT_LABELS])]}
        onAdd={(label) => void change(addLabels([label]))}
        onRemove={(label) => void change(removeLabel(label))}
      />
      <TagList
        title="Assignees"
        singular="assignee"
        empty="Nobody"
        values={pullRequest.assignees ?? []}
        options={[...new Set([author, ...repoAssignees, repoOwner])]}
        onAdd={(login) => void change(addAssignees([login]))}
        onRemove={(login) => void change(removeAssignees([login]))}
      />
    </aside>
  );
};
