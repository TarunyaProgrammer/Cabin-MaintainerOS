import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, GitPullRequest, LayoutGrid } from 'lucide-react';
import type { RepoOverview } from '@cabin/shared';
import { useInboxItems } from '../../hooks';
import { useInboxStore } from '../../inbox-store';
import { NO_FILTERS } from '../../lib/inbox';
import { filterRepositories, repoId, type RepoFilter } from '../../lib/repos';
import { useWorkspaceStore } from '../../workspace-store';
import { RepoMenu, StarButton } from '../repos/RepoControls';
import { RepoReorderList } from '../repos/RepoReorderList';
import { Popover } from '../ui/Popover';

const FILTERS: Record<RepoFilter, string> = { all: 'All repositories', starred: 'Starred', needs_me: 'Needs me' };

/** Drag handle and menu stay out of the way until the row is pointed at, focused or its menu is open. */
const REVEAL =
  'flex shrink-0 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 has-[[aria-expanded=true]]:opacity-100';

const EMPTY_TEXT: Record<RepoFilter, string> = {
  all: 'You own no repositories that are visible here.',
  starred: 'Star a repository to keep it at the top and find it here.',
  needs_me: 'No repository needs you right now.',
};

interface RepositoriesPanelProps {
  repositories: RepoOverview[];
  hiddenCount: number;
}

export const RepositoriesPanel: React.FC<RepositoriesPanelProps> = ({ repositories, hiddenCount }) => {
  const [filter, setFilter] = useState<RepoFilter>('all');
  const prefs = useWorkspaceStore((state) => state.prefs);
  const { needsYouByRepo } = useInboxItems();
  const shown = filterRepositories(repositories, filter, prefs, needsYouByRepo);

  return (
    <section style={{ gridArea: 'repos' }} aria-label="Repositories" className="ui-panel flex min-h-0 flex-col overflow-hidden pt-4">
      <div className="flex items-center gap-1 px-4 pb-2">
        <Popover
          label="Filter repositories"
          align="start"
          trigger={(props) => (
            <button type="button" {...props} className="ui-focus flex items-center gap-2 rounded-full px-2 py-1 text-[17px] tracking-[-0.01em] text-zinc-900">
              {FILTERS[filter]}
              <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
            </button>
          )}
        >
          {(close) => (
            <>
              {(Object.keys(FILTERS) as RepoFilter[]).map((option) => (
                <button
                  key={option}
                  type="button"
                  role="menuitemradio"
                  aria-checked={option === filter}
                  onClick={() => {
                    setFilter(option);
                    close();
                  }}
                  className="ui-menu-item justify-between"
                >
                  {FILTERS[option]}
                  {option === filter && <Check className="h-4 w-4" strokeWidth={1.4} aria-hidden />}
                </button>
              ))}
              {hiddenCount > 0 && (
                <Link to="/repos?show=hidden" role="menuitem" className="ui-menu-item">
                  {hiddenCount} hidden…
                </Link>
              )}
            </>
          )}
        </Popover>
        <Link to="/repos" aria-label="Open all repositories" title="All repositories" className="ui-icon-button ml-auto">
          <LayoutGrid className="h-[18px] w-[18px]" strokeWidth={1.4} aria-hidden />
        </Link>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-0.5">
        {shown.length === 0 ? (
          <p className="px-2 pt-2 text-zinc-700">{EMPTY_TEXT[filter]}</p>
        ) : (
          <RepoReorderList
            repositories={shown}
            label={FILTERS[filter]}
            className="space-y-0.5"
            rowClassName="group/row flex h-11 items-center gap-1 rounded-full pl-0.5 pr-1.5 transition-colors hover:bg-surface"
            renderRow={(repo, handle, move) => {
              const id = repoId(repo);
              const needs = needsYouByRepo.get(id.toLowerCase()) ?? 0;
              return (
                <>
                  <StarButton id={id} />
                  <span className="min-w-0 truncate pl-1 pr-1 text-zinc-900" title={repo.description || id}>
                    {repo.repo}
                  </span>
                  {needs === 0 && repo.openPullRequests > 0 && (
                    <span className="flex items-center gap-1 text-xs tabular-nums text-zinc-700" title={`${repo.openPullRequests} open pull requests`}>
                      <GitPullRequest className="h-3.5 w-3.5" strokeWidth={1.4} aria-hidden />
                      {repo.openPullRequests}
                      <span className="sr-only"> open pull requests</span>
                    </span>
                  )}
                  {needs > 0 && (
                    <Link
                      to="/inbox"
                      onClick={() => useInboxStore.getState().setFilters({ ...NO_FILTERS, repository: id })}
                      title={`${needs} need you`}
                      className="ui-count ui-focus ml-1 hover:bg-zinc-700"
                    >
                      {needs}
                      <span className="sr-only"> need you, open the inbox for {id}</span>
                    </Link>
                  )}
                  <span className={`${REVEAL} ml-auto`}>
                    {handle}
                    <RepoMenu repo={repo} onMove={move} />
                  </span>
                </>
              );
            }}
          />
        )}
      </div>
    </section>
  );
};
