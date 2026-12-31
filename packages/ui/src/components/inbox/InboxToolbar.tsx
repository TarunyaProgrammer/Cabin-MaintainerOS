import React, { useState } from 'react';
import { Bookmark, ListFilter, Search, X } from 'lucide-react';
import { useInboxStore } from '../../inbox-store';
import { NO_FILTERS } from '../../lib/inbox';
import { filtersToView, hasFilters, matchingView, viewToFilters } from '../../lib/views';
import { useWorkspaceStore } from '../../workspace-store';
import { Popover } from '../ui/Popover';

const SaveView: React.FC = () => {
  const filters = useInboxStore((state) => state.filters);
  const updatePrefs = useWorkspaceStore((state) => state.updatePrefs);
  const [name, setName] = useState('');

  return (
    <Popover
      label="Save this view"
      kind="dialog"
      width={260}
      trigger={(props) => (
        <button type="button" {...props} className="ui-focus inline-flex items-center gap-1.5 rounded text-zinc-800 underline-offset-4 hover:underline">
          <Bookmark className="h-4 w-4" strokeWidth={1.4} aria-hidden />
          Save view
        </button>
      )}
    >
      {(close) => (
        <form
          className="space-y-2 p-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim()) return;
            const view = filtersToView(crypto.randomUUID(), name, filters);
            void updatePrefs(({ savedViews }) => ({ savedViews: [...savedViews, view] }));
            setName('');
            close();
          }}
        >
          <label className="block text-xs text-zinc-700">
            Name
            <input
              autoFocus
              value={name}
              maxLength={60}
              onChange={(event) => setName(event.target.value)}
              placeholder="Island, people only"
              className="ui-input mt-1 w-full"
            />
          </label>
          <button type="submit" disabled={!name.trim()} className="ui-button-primary w-full">
            Save view
          </button>
        </form>
      )}
    </Popover>
  );
};

export const InboxToolbar: React.FC<{ repositories: string[] }> = ({ repositories }) => {
  const filters = useInboxStore((state) => state.filters);
  const setFilters = useInboxStore((state) => state.setFilters);
  const views = useWorkspaceStore((state) => state.prefs.savedViews);
  const updatePrefs = useWorkspaceStore((state) => state.updatePrefs);
  const active = matchingView(views, filters);
  const filterCount = Number(Boolean(filters.repository)) + Number(filters.hideBots);

  return (
    <div className="flex flex-wrap items-center gap-3">
      {views.length > 0 && (
        <div role="group" aria-label="Views" className="ui-segmented max-w-full flex-wrap">
          <button type="button" aria-pressed={!hasFilters(filters)} onClick={() => setFilters(NO_FILTERS)}>
            Everything
          </button>
          {views.map((view) => (
            <button
              key={view.id}
              type="button"
              aria-pressed={view === active}
              onClick={() => setFilters(viewToFilters(view))}
              className="max-w-[12rem] truncate"
            >
              {view.name}
            </button>
          ))}
        </div>
      )}
      <div className="relative min-w-[13rem] max-w-md flex-1">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-600" strokeWidth={1.4} aria-hidden />
        <input
          type="search"
          value={filters.search}
          onChange={(event) => setFilters({ search: event.target.value })}
          aria-label="Search pull requests"
          placeholder="Search title, author, label or #number"
          className="ui-input w-full !rounded-full !py-2 !pl-10"
        />
      </div>
      <Popover
        label="Filter pull requests"
        kind="dialog"
        width={280}
        trigger={(props) => (
          <button type="button" {...props} className="ui-focus inline-flex items-center gap-2 rounded-full px-3 py-2 text-zinc-800 hover:bg-zinc-900/[0.06]">
            <ListFilter className="h-4 w-4" strokeWidth={1.4} aria-hidden />
            Filter
            {filterCount > 0 && <span className="ui-count">{filterCount}</span>}
          </button>
        )}
      >
        {() => (
          <div className="space-y-3 p-2.5">
            <select
              value={filters.repository}
              onChange={(event) => setFilters({ repository: event.target.value })}
              aria-label="Repository"
              className="ui-input w-full !py-2"
            >
              <option value="">All repositories</option>
              {filters.repository && !repositories.includes(filters.repository) && (
                <option value={filters.repository}>{filters.repository}</option>
              )}
              {repositories.map((repository) => (
                <option key={repository} value={repository}>
                  {repository}
                </option>
              ))}
            </select>
            <label className="flex cursor-pointer items-center gap-2 text-zinc-800">
              <input
                type="checkbox"
                checked={filters.hideBots}
                onChange={(event) => setFilters({ hideBots: event.target.checked })}
                className="ui-focus h-4 w-4"
              />
              Hide bots
            </label>
          </div>
        )}
      </Popover>
      {hasFilters(filters) && !active && <SaveView />}
      {active && (
        <button
          type="button"
          onClick={() =>
            void updatePrefs(({ savedViews }) => ({ savedViews: savedViews.filter((view) => view.id !== active.id) }))
          }
          className="ui-focus inline-flex items-center gap-1.5 rounded text-zinc-800 underline-offset-4 hover:underline"
        >
          <X className="h-4 w-4" strokeWidth={1.4} aria-hidden />
          Delete view
        </button>
      )}
    </div>
  );
};
