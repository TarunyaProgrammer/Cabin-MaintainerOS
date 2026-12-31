import React from 'react';
import { MAX_BATCH_MERGES } from '../../lib/inbox';

interface BatchHeaderProps {
  total: number;
  chosen: number;
  allChosen: boolean;
  disabled: boolean;
  onToggleAll: () => void;
  onMerge: () => void;
}

export const BatchHeader: React.FC<BatchHeaderProps> = ({ total, chosen, allChosen, disabled, onToggleAll, onMerge }) => (
  <li className="flex flex-wrap items-center gap-3 bg-zinc-900/[0.04] px-5 py-2.5">
    <label className="flex flex-1 cursor-pointer items-center gap-3 text-zinc-900">
      <input
        type="checkbox"
        checked={allChosen}
        ref={(input) => {
          if (input) input.indeterminate = chosen > 0 && !allChosen;
        }}
        disabled={disabled}
        onChange={onToggleAll}
        aria-label="Select all dependency updates for merging"
        className="ui-focus h-4 w-4 shrink-0"
      />
      {total} dependency {total === 1 ? 'update' : 'updates'} ready
    </label>
    {total > MAX_BATCH_MERGES && <span className="text-xs text-zinc-700">Up to {MAX_BATCH_MERGES} at a time</span>}
    <button type="button" disabled={chosen === 0} onClick={onMerge} className="ui-button-primary !px-4 !py-1.5">
      {chosen === 0 ? 'Merge selected…' : `Merge ${chosen} selected…`}
    </button>
  </li>
);
