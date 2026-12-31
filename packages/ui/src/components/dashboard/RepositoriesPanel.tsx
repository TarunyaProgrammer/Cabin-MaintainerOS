import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, FolderGit2, GitPullRequest, LayoutGrid } from 'lucide-react';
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
      <div className="flex items-center gap-1 px-4 pb-3">
        <Popover
          label="Filter repositories"
          align="start"
          trigger={(props) => (
            <button type="button" {...props} className="ui-focus group flex items-center gap-2.5 rounded-full pr-3 text-zinc-900">
              <span className="ui-disc h-12 w-12 transition-colors group-hover:bg-zinc-700">
                <FolderGit2 className="h-[18px] w-[18px]" strokeWidth={1.4} aria-hidden />
              </span>
              <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
              {FILTERS[filter]}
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
            className="space-y-2.5"
            rowClassName="ui-capsule flex h-[52px] items-center gap-1 bg-surface/40 pl-2 pr-2.5 hover:bg-surface/90"
            renderRow={(repo, handle, move) => {
              const id = repoId(repo);
              const needs = needsYouByRepo.get(id.toLowerCase()) ?? 0;
              return (
                <>
                  {handle}
                  <StarButton id={id} />
                  <span className="min-w-0 flex-1 truncate pl-0.5 text-zinc-900" title={repo.description || id}>
                    {repo.repo}
                  </span>
                  {repo.openPullRequests > 0 && (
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
                  <RepoMenu repo={repo} onMove={move} />
                </>
              );
            }}
          />
        )}
      </div>
    </section>
  );
};
