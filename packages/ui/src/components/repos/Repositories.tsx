import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, FolderOpen, KeyRound, Lock, Search, Unlink } from 'lucide-react';
import type { RepoOverview, Repository } from '@cabin/shared';
import { useInboxItems, useNow, useRepositories } from '../../hooks';
import { useInboxStore } from '../../inbox-store';
import { openOnGitHub } from '../../lib/github';
import { NO_FILTERS, relativeAge } from '../../lib/inbox';
import { searchRepositories, sortRepositories, type SortKey } from '../../lib/repo-table';
import { filterRepositories, repoId, sameId, type RepoFilter } from '../../lib/repos';
import { useCabinStore } from '../../store';
import { useWorkspaceStore } from '../../workspace-store';
import { EmptyState } from '../ui/EmptyState';
import { RepoMenu, StarButton } from './RepoControls';
import { RepoReorderList } from './RepoReorderList';

type Show = RepoFilter | 'hidden';

const SHOW_NAMES: Record<Show, string> = { all: 'All', starred: 'Starred', needs_me: 'Needs me', hidden: 'Hidden' };

const COLUMNS = 'grid grid-cols-[52px_minmax(0,1fr)_72px_64px_64px_64px_104px_32px] items-center gap-x-3 px-3';

const EMPTY_TEXT: Record<Show, string> = {
  all: 'You own no repositories yet, or your token cannot see them.',
  starred: 'No starred repositories. Star one to keep it at the top everywhere.',
  needs_me: 'No repository needs you right now.',
  hidden: 'Nothing is hidden.',
};

const SortHeader: React.FC<{ name: string; sort: SortKey; current: SortKey; onSort: (key: SortKey) => void; end?: boolean }> = ({
  name,
  sort,
  current,
  onSort,
  end,
}) => (
  <button
    type="button"
    aria-pressed={sort === current}
    title={sort === current ? 'Back to your own order' : `Sort by ${name.toLowerCase()}`}
    onClick={() => onSort(sort === current ? 'manual' : sort)}
    className={`ui-focus rounded py-1 text-xs underline-offset-4 hover:underline ${end ? 'text-right' : 'text-left'} ${
      sort === current ? 'text-ink underline' : 'text-zinc-700'
    }`}
  >
    {name}
  </button>
);

const Count: React.FC<{ value: number; name: string }> = ({ value, name }) => (
  <span className={`text-right tabular-nums ${value === 0 ? 'text-zinc-500' : 'text-zinc-900'}`}>
    {value.toLocaleString()}
    <span className="sr-only"> {name}</span>
  </span>
);

const OtherClones: React.FC<{ clones: Repository[] }> = ({ clones }) => {
  const { openLocalFolder, deleteRepository } = useCabinStore();
  return (
    <section aria-labelledby="clones-title" className="space-y-2.5">
      <h2 id="clones-title" className="ui-section-title">
        Local clones of other repositories
      </h2>
      <ul className="ui-panel divide-y divide-zinc-200 px-5 py-1">
        {clones.map((clone) => (
          <li key={clone.id} className="flex items-center gap-3 py-2.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-zinc-900">
                {clone.owner}/{clone.name}
              </span>
              <span className="block truncate text-xs text-zinc-600">
                {clone.localPath}, synced {clone.lastSyncedAt ? new Date(clone.lastSyncedAt).toLocaleString() : 'never'}
              </span>
            </span>
            <button type="button" onClick={() => void openLocalFolder(clone.owner, clone.name)} aria-label={`Open the folder of ${clone.owner}/${clone.name}`} title="Open local folder" className="ui-icon-button">
              <FolderOpen className="h-4 w-4" strokeWidth={1.4} aria-hidden />
            </button>
            <button type="button" onClick={() => void deleteRepository(clone.id)} aria-label={`Forget the local clone of ${clone.owner}/${clone.name}`} title="Forget local clone" className="ui-icon-button">
              <Unlink className="h-4 w-4" strokeWidth={1.4} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};

export const Repositories: React.FC = () => {
  const navigate = useNavigate();
  const now = useNow();
  const [params, setParams] = useSearchParams();
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const clones = useCabinStore((state) => state.repositories);
  const { overview, refreshing, refreshError, refresh } = useWorkspaceStore();
  const { visible, hidden, prefs } = useRepositories();
  const { needsYouByRepo } = useInboxItems();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('manual');

  useEffect(() => {
    void useCabinStore.getState().loadRepositories();
  }, []);

  const requested = params.get('show') as Show | null;
  const show: Show = requested && requested in SHOW_NAMES ? requested : 'all';

  const shown = useMemo(() => {
    const base = show === 'hidden' ? hidden : filterRepositories(visible, show, prefs, needsYouByRepo);
    return sortRepositories(searchRepositories(base, search), sort, needsYouByRepo);
  }, [show, hidden, visible, prefs, needsYouByRepo, search, sort]);

  const owned = overview?.repositories ?? [];
  const otherClones = clones.filter((clone) => !owned.some((repo) => sameId(repoId(repo), `${clone.owner}/${clone.name}`)));

  const row = (repo: RepoOverview, handle: React.ReactNode, move: (delta: 1 | -1) => void) => {
    const id = repoId(repo);
    const needs = needsYouByRepo.get(id.toLowerCase()) ?? 0;
    const clone = clones.find((other) => sameId(`${other.owner}/${other.name}`, id));
    return (
      <>
        <span className="flex items-center justify-end">
          {handle}
          <StarButton id={id} />
        </span>
        <span className="min-w-0">
          <span className="flex items-center gap-1.5">
            <button type="button" onClick={() => openOnGitHub(id)} title={`Open ${id} on GitHub`} className="ui-focus truncate rounded text-zinc-900 underline-offset-4 hover:underline">
              {repo.repo}
            </button>
            {repo.isPrivate && <Lock className="h-3 w-3 shrink-0 text-zinc-600" strokeWidth={1.5} aria-label="Private" />}
            {repo.isFork && <span className="shrink-0 text-xs text-zinc-600">Fork</span>}
            {clone && <FolderOpen className="h-3.5 w-3.5 shrink-0 text-zinc-600" strokeWidth={1.4} aria-label="Cloned on this computer" />}
          </span>
          <span className="block truncate text-xs text-zinc-600">{[repo.language, repo.description].filter(Boolean).join(', ') || 'No description'}</span>
        </span>
        <span className="text-right">
          {needs > 0 ? (
            <button
              type="button"
              onClick={() => {
                useInboxStore.getState().setFilters({ ...NO_FILTERS, repository: id });
                navigate('/inbox');
              }}
              title="Show in the inbox"
              className="ui-count ui-focus hover:bg-zinc-700"
            >
              {needs}
              <span className="sr-only"> need you, open the inbox for {id}</span>
            </button>
          ) : (
            <Count value={0} name="need you" />
          )}
        </span>
        <Count value={repo.openPullRequests} name="open pull requests" />
        <Count value={repo.openIssues} name="open issues" />
        <Count value={repo.stars} name="stars" />
        <time dateTime={repo.pushedAt} title={`Last push ${new Date(repo.pushedAt).toLocaleString()}`} className="text-right text-xs text-zinc-700">
          {relativeAge(repo.pushedAt, now)}
        </time>
        <RepoMenu repo={repo} clone={clone} onMove={sort === 'manual' ? move : undefined} />
      </>
    );
  };

  const list = () => {
    if (!overview?.fetchedAt) {
      if (!hasToken && overview) {
        return (
          <EmptyState icon={KeyRound} title="Connect GitHub to list your repositories" detail="Add a GitHub token in Settings.">
            <button type="button" onClick={() => navigate('/settings')} className="ui-button-primary">
              Open Settings
            </button>
          </EmptyState>
        );
      }
      if (refreshError && !refreshing) {
        return (
          <EmptyState icon={AlertTriangle} title="Your repositories could not be loaded" detail={refreshError} role="alert">
            <button type="button" onClick={() => void refresh(true)} className="ui-button-primary">
              Try again
            </button>
          </EmptyState>
        );
      }
      return (
        <div role="status" className="ui-panel space-y-5 p-6">
          <span className="sr-only">Loading your repositories…</span>
          {[60, 40, 52, 34].map((width) => (
            <div key={width} className="ui-skeleton h-4" style={{ width: `${width}%` }} aria-hidden />
          ))}
        </div>
      );
    }
    return (
      <div className="ui-panel p-3">
        <div className={`${COLUMNS} border-b border-zinc-300 pb-1.5`}>
          <span />
          <SortHeader name="Name" sort="name" current={sort} onSort={setSort} />
          <SortHeader name="Needs you" sort="needs" current={sort} onSort={setSort} end />
          <SortHeader name="Open PRs" sort="pulls" current={sort} onSort={setSort} end />
          <SortHeader name="Issues" sort="issues" current={sort} onSort={setSort} end />
          <SortHeader name="Stars" sort="stars" current={sort} onSort={setSort} end />
          <SortHeader name="Last push" sort="pushed" current={sort} onSort={setSort} end />
          <span />
        </div>
        {shown.length === 0 ? (
          <p className="px-4 py-6 text-zinc-700">{search.trim() ? `No repository matches "${search.trim()}".` : EMPTY_TEXT[show]}</p>
        ) : sort === 'manual' ? (
          <RepoReorderList
            repositories={shown}
            label="Repositories"
            rowClassName={`${COLUMNS} min-h-[52px] rounded-2xl py-1.5 hover:bg-surface`}
            renderRow={row}
          />
        ) : (
          <ul>
            {shown.map((repo) => (
              <li key={repoId(repo)} className={`${COLUMNS} min-h-[52px] rounded-2xl py-1.5 hover:bg-surface`}>
                {row(repo, null, () => {})}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Show" className="ui-segmented">
          {(Object.keys(SHOW_NAMES) as Show[]).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={option === show}
              onClick={() => setParams(option === 'all' ? {} : { show: option }, { replace: true })}
            >
              {SHOW_NAMES[option]}
              {option === 'hidden' && hidden.length > 0 && <span className="ml-1.5 tabular-nums text-zinc-600">{hidden.length}</span>}
            </button>
          ))}
        </div>
        <div className="relative min-w-[14rem] max-w-sm flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-600" strokeWidth={1.4} aria-hidden />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Filter repositories"
            placeholder="Filter by name, description or language"
            className="ui-input w-full !rounded-full !py-2 !pl-10"
          />
        </div>
        <p className="ml-auto text-xs text-zinc-700">
          {sort === 'manual' ? 'Your order. Drag a row to move it.' : 'Sorted. Select the heading again for your own order.'}
        </p>
      </div>
      {list()}
      {otherClones.length > 0 && <OtherClones clones={otherClones} />}
    </div>
  );
};
