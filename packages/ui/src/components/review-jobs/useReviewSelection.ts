import { useMemo, useRef, useState } from 'react';
import type { ReviewRequest } from '@cabin/shared';
import { toggleSelection } from '../../lib/review-jobs';

export interface SelectableRow {
  key: string;
  request: ReviewRequest;
}

export interface RowSelection {
  checked: boolean;
  /** Something is selected, so every row shows its checkbox. */
  selecting: boolean;
  onToggle: (withRange: boolean) => void;
}

/** Rows picked for an AI review. Rows that are filtered out or collapsed do not count. */
export const useReviewSelection = (rows: SelectableRow[]) => {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const chosen = useMemo(() => rows.filter((row) => selected.has(row.key)), [rows, selected]);

  const forRow = (key: string): RowSelection => ({
    checked: selected.has(key),
    selecting: chosen.length > 0,
    onToggle: (withRange) => {
      setSelected(toggleSelection(rows.map((row) => row.key), selected, key, withRange ? anchor.current : null));
      anchor.current = key;
    },
  });
  const clear = () => {
    anchor.current = null;
    setSelected(new Set());
  };

  return { requests: chosen.map((row) => row.request), forRow, clear };
};

/** The x key on a focused row, or on anything in it that takes no text. */
export const toggleOnKey = (event: React.KeyboardEvent, selection: RowSelection | undefined): void => {
  if (!selection || event.key !== 'x' || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if ((event.target as HTMLElement).matches('textarea, select, input:not([type=checkbox])')) return;
  event.preventDefault();
  selection.onToggle(false);
};
