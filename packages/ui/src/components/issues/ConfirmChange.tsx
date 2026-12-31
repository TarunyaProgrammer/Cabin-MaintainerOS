import React, { useState } from 'react';
import type { IssueChange, IssueItem } from '@cabin/shared';
import { useIssuesStore, type PendingConfirm } from '../../issues-store';
import { itemKey } from '../../lib/inbox';
import { Dialog } from '../inbox/Dialog';
import { useLimit } from './actions';

const quoted = (names: string[]): string => names.map((name) => `“${name}”`).join(', ');

const describe = (change: IssueChange, target: string): { title: string; effect: string; button: string } => {
  switch (change.type) {
    case 'add_labels':
      return { title: `Label ${target}?`, effect: `Adds ${quoted(change.labels)}.`, button: 'Label' };
    case 'remove_labels':
      return { title: `Label ${target}?`, effect: `Removes ${quoted(change.labels)}.`, button: 'Label' };
    case 'assign':
      return { title: `Assign @${change.login} to ${target}?`, effect: 'GitHub notifies them.', button: 'Assign' };
    case 'unassign':
      return {
        title: `Unassign @${change.login} from ${target}?`,
        effect: 'It becomes free for others. No comment is posted.',
        button: 'Unassign',
      };
    case 'set_milestone':
      return change.milestone === null
        ? { title: `Remove the milestone from ${target}?`, effect: '', button: 'Remove milestone' }
        : { title: `Set the milestone of ${target}?`, effect: '', button: 'Set milestone' };
    case 'close':
      return {
        title: `Close ${target}?`,
        effect: `${change.reason === 'completed' ? 'Closed as completed.' : 'Closed as not planned.'} No comment is posted. You can reopen a closed issue at any time.`,
        button: 'Close',
      };
    default:
      return { title: `Change ${target}?`, effect: '', button: 'Change' };
  }
};

interface ConfirmChangeProps {
  confirm: PendingConfirm;
  onClose: () => void;
  onApplied: (items: IssueItem[]) => void;
}

export const ConfirmChange: React.FC<ConfirmChangeProps> = ({ confirm, onClose, onApplied }) => {
  const { items, changes } = confirm;
  const apply = useIssuesStore((state) => state.apply);
  const milestones = useIssuesStore((state) => state.options);
  const [override, setOverride] = useState(false);
  const results = useIssuesStore((state) => state.results);

  const target = items.length === 1 ? `#${items[0].number}` : `${items.length} issues`;
  const texts = changes.map((change) => describe(change, target));
  const [first] = changes;
  const login = first.type === 'assign' ? first.login : '';
  const limit = useLimit(login, items);
  const last = items.length === 1 ? results[itemKey(items[0])] : undefined;
  const refusal = login && last && !last.ok && last.type === 'assign' ? last.message : null;
  const over = Boolean(login && limit?.over);

  const milestone =
    first.type === 'set_milestone' && first.milestone !== null
      ? Object.values(milestones).flatMap((entry) => entry.data?.milestones ?? []).find((entry) => entry.number === first.milestone)
      : undefined;

  const run = () => {
    if (over && !override) return;
    onClose();
    void apply(
      items,
      changes.map((change) => (change.type === 'assign' ? { ...change, overrideLimit: override } : change))
    ).then(() => onApplied(items));
  };

  return (
    <Dialog
      title={texts[0].title}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="ui-button-secondary">
            Cancel
          </button>
          <button type="button" onClick={run} disabled={over && !override} className="ui-button-primary">
            {items.length > 1 ? `${texts[0].button} ${items.length} issues` : texts[0].button}
          </button>
        </>
      }
    >
      <p>
        {milestone && `New milestone: ${milestone.title}. `}
        {texts.map((text) => text.effect).join(' ')}
        {login && limit && ` They have ${limit.current} of ${limit.max} issues now.`}
      </p>
      <ul className="max-h-60 divide-y divide-zinc-200 overflow-y-auto border-y border-zinc-200">
        {items.map((item: IssueItem) => (
          <li key={itemKey(item)} className="flex gap-3 py-2">
            <span className="w-10 shrink-0 tabular-nums text-zinc-600">#{item.number}</span>
            <span className="min-w-0 break-words text-zinc-900">
              <bdi>{item.title}</bdi>
            </span>
          </li>
        ))}
      </ul>
      {refusal && <p className="break-words text-rose-700">Last time: {refusal}</p>}
      {(over || refusal) && (
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
          <input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} className="ui-focus mt-0.5 h-4 w-4" />
          <span>
            Go past the limit
            {limit?.over && `: @${login} would have ${limit.after} issues, the limit is ${limit.max}`}
          </span>
        </label>
      )}
    </Dialog>
  );
};
