import React, { useEffect, useMemo, useState } from 'react';
import { Check, Minus } from 'lucide-react';
import type { IssueItem, IssueOptions } from '@cabin/shared';
import { useIssuesStore } from '../../issues-store';
import type { Coverage } from '../../lib/issues';
import { repoId, sameId } from '../../lib/repos';

export interface PickerOption {
  id: string;
  text: string;
  hint?: string;
  state: Coverage;
}

interface OptionPickerProps {
  /** Repositories the options come from. Only what all of them offer can be picked. */
  items: IssueItem[];
  placeholder: string;
  emptyText: string;
  options: (sources: IssueOptions[]) => PickerOption[];
  /** An option for text that matches nothing exactly. */
  custom?: (query: string) => PickerOption | null;
  /** Picks one option and is done. */
  onPick?: (option: PickerOption) => void;
  /** Collects ticks until Apply is pressed. */
  onApply?: (add: string[], remove: string[]) => void;
}

const StateBox: React.FC<{ state: Coverage }> = ({ state }) => (
  <span
    aria-hidden
    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
      state === 'none' ? 'border-zinc-400' : 'border-ink bg-ink text-onInk'
    }`}
  >
    {state === 'all' && <Check className="h-3 w-3" strokeWidth={2} />}
    {state === 'some' && <Minus className="h-3 w-3" strokeWidth={2} />}
  </span>
);

/** Names that every repository has, in the order of the first one. */
export const common = <T,>(lists: T[][], name: (entry: T) => string): T[] =>
  (lists[0] ?? []).filter((entry) => lists.every((list) => list.some((other) => sameId(name(other), name(entry)))));

/** Content of a popover: a search box and the options of the repositories, loaded when it opens. */
export const OptionPicker: React.FC<OptionPickerProps> = ({ items, placeholder, emptyText, options, custom, onPick, onApply }) => {
  const known = useIssuesStore((state) => state.options);
  const [query, setQuery] = useState('');
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const repositories = useMemo(() => [...new Map(items.map((item) => [repoId(item).toLowerCase(), item])).entries()], [items]);

  useEffect(() => {
    for (const [, item] of repositories) void useIssuesStore.getState().loadOptions(item);
  }, []);

  const loaded = repositories.map(([id]) => known[id]);
  const error = loaded.find((entry) => entry?.error)?.error;
  const sources = loaded.flatMap((entry) => (entry?.data ? [entry.data] : []));
  const ready = sources.length === repositories.length;
  const all = ready ? options(sources) : [];
  const typed = query.trim();
  const matches = all.filter((option) => option.text.toLowerCase().includes(typed.toLowerCase()));
  const extra = ready && typed && !all.some((option) => sameId(option.id, typed)) ? custom?.(typed) : null;
  const shown = extra ? [...matches, extra] : matches;

  const stateOf = (option: PickerOption): Coverage =>
    option.id in ticks ? (ticks[option.id] ? 'all' : 'none') : option.state;
  const changed = all.filter((option) => stateOf(option) !== option.state);

  const pick = (option: PickerOption) => {
    if (onPick) onPick(option);
    else setTicks({ ...ticks, [option.id]: stateOf(option) !== 'all' });
  };

  const moveFocus = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('input, [data-option]')];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    stops[(at + (event.key === 'ArrowDown' ? 1 : -1) + stops.length) % stops.length]?.focus();
  };

  return (
    <div onKeyDown={moveFocus}>
      <input
        type="text"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !shown[0] || !query.trim()) return;
          event.preventDefault();
          pick(shown[0]);
        }}
        aria-label={placeholder}
        placeholder={placeholder}
        spellCheck={false}
        className="ui-input w-full !px-3.5 !py-2"
      />
      {/* A fixed height: the popover is placed before the options have arrived. */}
      <div className="mt-1.5 h-56 overflow-y-auto">
        {ready ? (
          <ul>
            {shown.map((option) => {
              const state = stateOf(option);
              return (
                <li key={option.id}>
                  <button
                    type="button"
                    data-option
                    aria-pressed={state === 'some' ? 'mixed' : state === 'all'}
                    onClick={() => pick(option)}
                    className="ui-menu-item"
                  >
                    <StateBox state={state} />
                    <span className="min-w-0 flex-1 truncate">{option.text}</span>
                    {option.hint && <span className="shrink-0 text-xs text-zinc-600">{option.hint}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : error ? (
          <p role="alert" className="break-words px-3 py-3 text-rose-700">
            {error}
          </p>
        ) : (
          <p role="status" className="px-3 py-3 text-zinc-600">
            Loading…
          </p>
        )}
        {ready && shown.length === 0 && <p className="px-3 py-3 text-zinc-600">{all.length === 0 ? emptyText : 'Nothing matches.'}</p>}
      </div>
      {onApply && (
        <button
          type="button"
          disabled={changed.length === 0}
          onClick={() =>
            onApply(
              changed.filter((option) => ticks[option.id]).map((option) => option.id),
              changed.filter((option) => !ticks[option.id]).map((option) => option.id)
            )
          }
          className="ui-button-primary mt-1.5 w-full"
        >
          Apply
        </button>
      )}
    </div>
  );
};
