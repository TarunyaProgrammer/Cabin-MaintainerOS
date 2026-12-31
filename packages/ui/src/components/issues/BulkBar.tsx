import React from 'react';
import { ChevronUp, X } from 'lucide-react';
import type { IssueChange, IssueItem } from '@cabin/shared';
import { useIssuesStore } from '../../issues-store';
import { MAX_SELECTED } from '../../lib/issues';
import { Popover } from '../ui/Popover';
import { AssigneePicker, LabelPicker, MilestonePicker, isOneRepository, type ChangePickerProps } from './pickers';

const BUTTON =
  'ui-focus-ink inline-flex items-center gap-1 rounded-full px-3 py-1.5 leading-5 transition-colors hover:bg-onInk/15 disabled:text-onInkMuted disabled:hover:bg-transparent';

export const CLOSE_REASONS = [
  { reason: 'completed', text: 'Close as completed' },
  { reason: 'not_planned', text: 'Close as not planned' },
] as const;

const PICKERS: { name: string; Picker: React.FC<ChangePickerProps> }[] = [
  { name: 'Label', Picker: LabelPicker },
  { name: 'Assign', Picker: AssigneePicker },
  { name: 'Milestone', Picker: MilestonePicker },
];

export const BulkBar: React.FC<{ items: IssueItem[]; onClear: () => void }> = ({ items, onClear }) => {
  const ask = useIssuesStore((state) => state.ask);
  const confirm = (close: () => void, changes: IssueChange[]) => {
    close();
    ask({ items, changes });
  };

  return (
    <div
      role="toolbar"
      aria-label="Change the selected issues"
      className="ui-dialog mx-auto flex max-w-full shrink-0 flex-wrap items-center gap-x-0.5 rounded-[24px] bg-ink py-1.5 pl-5 pr-1.5 text-onInk"
    >
      <span role="status" className="mr-2 whitespace-nowrap tabular-nums">
        {items.length} selected
        {items.length === MAX_SELECTED && <span className="text-onInkMuted">, the most at once</span>}
      </span>
      {PICKERS.map(({ name, Picker }) => {
        const blocked = name === 'Milestone' && !isOneRepository(items);
        return (
          <Popover
            key={name}
            label={name}
            kind="dialog"
            width={260}
            align="start"
            trigger={(props) => (
              <button
                type="button"
                {...props}
                disabled={blocked}
                title={blocked ? 'Milestones can be set for issues of one repository at a time' : undefined}
                className={BUTTON}
              >
                {name}
                <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
              </button>
            )}
          >
            {(close) => <Picker items={items} onChanges={(changes) => confirm(close, changes)} />}
          </Popover>
        );
      })}
      <Popover
        label="Close issues"
        align="start"
        trigger={(props) => (
          <button type="button" {...props} className={BUTTON}>
            Close
            <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
          </button>
        )}
      >
        {(close) =>
          CLOSE_REASONS.map(({ reason, text }) => (
            <button key={reason} type="button" role="menuitem" onClick={() => confirm(close, [{ type: 'close', reason }])} className="ui-menu-item">
              {text}…
            </button>
          ))
        }
      </Popover>
      <button type="button" onClick={onClear} aria-label="Clear the selection" title="Clear" className="ui-focus-ink ml-1 inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-onInk/15">
        <X className="h-4 w-4" strokeWidth={1.5} aria-hidden />
      </button>
    </div>
  );
};
