import React, { useMemo } from 'react';
import { ArrowUpDown, Check, ListFilter, Search, X } from 'lucide-react';
import type { IssueItem } from '@cabin/shared';
import { useIssuesStore } from '../../issues-store';
import {
  NO_ISSUE_FILTERS,
  SORT_NAMES,
  filterChips,
  filterOptions,
  type IssueFilters,
  type IssueSort,
} from '../../lib/issues';
import { LimitsPopover } from '../contributors/LimitsPopover';
import { Popover } from '../ui/Popover';

const FilterSelect: React.FC<{
  label: string;
  value: string;
  any: string;
  options: { value: string; text: string }[];
  onChange: (value: string) => void;
}> = ({ label, value, any, options, onChange }) => (
  <label className="flex items-center justify-between gap-3 text-zinc-800">
    {label}
    <select value={value} onChange={(event) => onChange(event.target.value)} className="ui-input w-44 !py-1.5 !pl-3">
      <option value="">{any}</option>
      {value && !options.some((option) => option.value === value) && <option value={value}>{value}</option>}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.text}
        </option>
      ))}
    </select>
  </label>
);

const plain = (values: string[]) => values.map((value) => ({ value, text: value }));

const FilterMenu: React.FC<{ items: IssueItem[] }> = ({ items }) => {
  const filters = useIssuesStore((state) => state.filters);
  const setFilters = useIssuesStore((state) => state.setFilters);
  const options = useMemo(() => filterOptions(items), [items]);
  const toggle = (name: string) =>
    setFilters({
      labels: filters.labels.includes(name) ? filters.labels.filter((other) => other !== name) : [...filters.labels, name],
    });

  return (
    <div className="space-y-2.5 p-3">
      {options.repositories.length > 1 && (
        <FilterSelect
          label="Repository"
          any="Any"
          value={filters.repository}
          options={plain(options.repositories)}
          onChange={(repository) => setFilters({ repository })}
        />
      )}
      <FilterSelect
        label="Priority"
        any="Any"
        value={filters.priority}
        options={[
          { value: 'high', text: 'High' },
          { value: 'medium', text: 'Medium' },
          { value: 'low', text: 'Low' },
        ]}
        onChange={(priority) => setFilters({ priority: priority as IssueFilters['priority'] })}
      />
      {(options.milestones.length > 0 || filters.milestone) && (
        <FilterSelect
          label="Milestone"
          any="Any"
          value={filters.milestone}
          options={plain(options.milestones)}
          onChange={(milestone) => setFilters({ milestone })}
        />
      )}
      {(options.assignees.length > 0 || filters.assignee) && (
        <FilterSelect
          label="Assignee"
          any="Anyone"
          value={filters.assignee}
          options={plain(options.assignees)}
          onChange={(assignee) => setFilters({ assignee })}
        />
      )}
      {options.labels.length > 0 && (
        <fieldset>
          <legend className="pb-1 pt-1 text-zinc-800">Labels</legend>
          <div className="-mx-2 max-h-52 overflow-y-auto">
            {options.labels.map(({ name, count }) => (
              <label key={name} className="ui-menu-item cursor-pointer !py-1.5">
                <input type="checkbox" checked={filters.labels.includes(name)} onChange={() => toggle(name)} className="ui-focus h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="text-xs tabular-nums text-zinc-600">{count}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
};

export const IssueToolbar: React.FC<{ items: IssueItem[] }> = ({ items }) => {
  const { filters, sort, setFilters, setSort } = useIssuesStore();
  const chips = filterChips(filters);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <div className="relative mr-1 min-w-0 max-w-md flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-600" strokeWidth={1.4} aria-hidden />
          <input
            type="search"
            value={filters.search}
            onChange={(event) => setFilters({ search: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.stopPropagation();
              if (filters.search) setFilters({ search: '' });
              else event.currentTarget.blur();
            }}
            aria-label="Search issues"
            placeholder="Search title, person, label or #number"
            className="ui-input w-full !rounded-full !py-2 !pl-10"
          />
        </div>
        <Popover
          label="Filter issues"
          kind="dialog"
          width={300}
          trigger={(props) => (
            <button
              type="button"
              {...props}
              className="ui-focus inline-flex h-8 items-center gap-2 rounded-full px-3 text-zinc-800 transition-colors hover:bg-zinc-900/[0.07]"
            >
              <ListFilter className="h-4 w-4" strokeWidth={1.4} aria-hidden />
              Filter
            </button>
          )}
        >
          {() => <FilterMenu items={items} />}
        </Popover>
        <Popover
          label="Sort issues"
          trigger={(props) => (
            <button type="button" {...props} aria-label={`Sort: ${SORT_NAMES[sort]}`} title={`Sort: ${SORT_NAMES[sort]}`} className="ui-icon-button">
              <ArrowUpDown className="h-4 w-4" strokeWidth={1.4} aria-hidden />
            </button>
          )}
        >
          {(close) =>
            (Object.keys(SORT_NAMES) as IssueSort[]).map((option) => (
              <button
                key={option}
                type="button"
                role="menuitemradio"
                aria-checked={option === sort}
                onClick={() => {
                  setSort(option);
                  close();
                }}
                className="ui-menu-item justify-between"
              >
                {SORT_NAMES[option]}
                {option === sort && <Check className="h-4 w-4" strokeWidth={1.4} aria-hidden />}
              </button>
            ))
          }
        </Popover>
        <LimitsPopover />
      </div>
      {chips.length > 0 && (
        <ul aria-label="Active filters" className="flex flex-wrap items-center gap-1.5">
          {chips.map((chip) => (
            <li key={chip.id}>
              <button
                type="button"
                onClick={() => setFilters(chip.without)}
                aria-label={`Remove filter ${chip.text}`}
                className="ui-focus inline-flex max-w-[16rem] items-center gap-1.5 rounded-full border border-zinc-300 bg-surface/80 py-1 pl-3 pr-2 text-xs text-zinc-800 transition-colors hover:border-zinc-500"
              >
                <span className="truncate">{chip.text}</span>
                <X className="h-3 w-3 shrink-0" strokeWidth={1.5} aria-hidden />
              </button>
            </li>
          ))}
          {chips.length > 1 && (
            <li>
              <button
                type="button"
                onClick={() => setFilters({ ...NO_ISSUE_FILTERS, search: filters.search })}
                className="ui-focus rounded px-1 text-xs text-zinc-700 underline underline-offset-4 hover:text-zinc-900"
              >
                Clear all
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
};
