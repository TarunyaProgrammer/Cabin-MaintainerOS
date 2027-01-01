import React, { useEffect, useState } from 'react';
import { FolderGit2, Search } from 'lucide-react';
import { mayAutoAssign, mayNotify, type AutoAssignPreview, type RepoRules, type RepoRulesUpdate } from '@cabin/shared';
import { useWorkspaceStore } from '../../workspace-store';
import { errorMessage } from '../../lib/errors';
import { orderRepositories, repoId, sameId, toggleId } from '../../lib/repos';
import { Dialog } from '../inbox/Dialog';
import { EmptyState } from '../ui/EmptyState';
import { AutoAssignLog } from './AutoAssignLog';
import { ErrorText, listClass, smallSecondary, Switch } from './parts';

const SEARCH_FROM = 8;

const ConfirmAutoAssign: React.FC<{ name: string; onClose: () => void; onConfirm: () => void }> = ({
  name,
  onClose,
  onConfirm,
}) => {
  const [preview, setPreview] = useState<AutoAssignPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isOpen = true;
    window.electronAPI.previewAutoAssign([name]).then(
      (result) => isOpen && setPreview(result),
      (err) => isOpen && setError(errorMessage(err))
    );
    return () => {
      isOpen = false;
    };
  }, [name]);

  const people = new Set(preview?.assign.map(({ login }) => login.toLowerCase())).size;

  return (
    <Dialog
      title={`Assign people in ${name}?`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="ui-button-secondary">
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={!preview && !error} className="ui-button-primary">
            Switch on
          </button>
        </>
      }
    >
      <p>
        While Cabin is open, it assigns the first person who asks, or who has an open pull request for the issue, without
        asking you.
      </p>
      <div aria-live="polite" className="space-y-3">
        {error ? (
          <ErrorText>Cabin could not check what would happen now: {error}</ErrorText>
        ) : !preview ? (
          <p className="text-zinc-600">Checking the open issues…</p>
        ) : (
          <>
            <p className="text-zinc-900">
              {people === 0
                ? 'Nobody would be assigned now.'
                : `${people} ${people === 1 ? 'person' : 'people'} would be assigned now:`}
            </p>
            {people > 0 && (
              <ul className="max-h-60 divide-y divide-zinc-200 overflow-y-auto border-y border-zinc-200">
                {preview.assign.map(({ ref, title, login }) => (
                  <li key={ref.number} className="py-2 break-words">
                    <span className="text-zinc-900">@{login}</span>{' '}
                    <span className="text-zinc-600">
                      #{ref.number} <bdi>{title}</bdi>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {preview.needsYou > 0 && (
              <p>{preview.needsYou === 1 ? '1 issue needs' : `${preview.needsYou} issues need`} your decision.</p>
            )}
            {preview.incomplete.length > 0 && (
              <p>GitHub did not return all issues of this repository. Cabin waits until it does.</p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
};

export const RepositoriesTab: React.FC = () => {
  const { overview, refreshing, refreshError, refresh, prefs } = useWorkspaceStore();
  const [rules, setRules] = useState<RepoRules | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<{ name: string; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = () => {
    setLoadError(null);
    window.electronAPI.getRepoRules().then(setRules, (err) => setLoadError(errorMessage(err)));
  };
  useEffect(() => {
    load();
    return window.electronAPI.onRepoRulesUpdated(setRules);
  }, []);

  const save = async (name: string, update: RepoRulesUpdate) => {
    setSaving(true);
    setSaveError(null);
    try {
      setRules(await window.electronAPI.saveRepoRules(update));
    } catch (err) {
      setSaveError({ name, message: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  const repositories = orderRepositories(overview?.repositories ?? [], prefs);
  const error = loadError ?? (repositories.length === 0 ? refreshError : null);

  if (error) {
    return (
      <div className="space-y-3">
        <ErrorText>{error}</ErrorText>
        <button type="button" onClick={() => (loadError ? load() : void refresh(true))} className={smallSecondary}>
          Try again
        </button>
      </div>
    );
  }
  if (!rules || (repositories.length === 0 && (refreshing || !overview))) {
    return (
      <div role="status" className="ui-panel space-y-5 px-5 py-5">
        <span className="sr-only">Loading</span>
        {[1, 2, 3].map((i) => (
          <div key={i} className="ui-skeleton h-4 w-2/3" />
        ))}
      </div>
    );
  }
  if (repositories.length === 0) {
    return <EmptyState icon={FolderGit2} title="No repositories" detail="Repositories you own on GitHub appear here." />;
  }

  const names = repositories.map(repoId);
  const text = search.trim().toLowerCase();
  const shown = repositories.filter((repo) => repoId(repo).toLowerCase().includes(text));
  const withoutName = (list: string[], name: string) => list.filter((other) => !sameId(other, name));

  return (
    <div className="space-y-8">
      <section aria-label="Repositories" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-zinc-700">Choose what Cabin does on its own, and what it tells you about.</p>
          {repositories.length >= SEARCH_FROM && (
            <div className="relative min-w-[12rem] max-w-sm flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-600" strokeWidth={1.4} aria-hidden />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Filter repositories"
                placeholder="Find a repository"
                className="ui-input w-full !rounded-full !py-2 !pl-10"
              />
            </div>
          )}
        </div>

        {shown.length === 0 ? (
          <p role="status" className="text-zinc-600">No repository matches “{search.trim()}”.</p>
        ) : (
          <ul className={listClass}>
            {shown.map((repo) => {
              const name = repoId(repo);
              const isOn = mayAutoAssign(rules, repo);
              return (
                <li key={name} className="space-y-2 px-5 py-3.5">
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5">
                    <p className="min-w-[10rem] flex-1 break-words text-sm text-zinc-900">
                      <span className="text-zinc-600">{repo.owner}/</span>
                      {repo.repo}
                    </p>
                    <div className="flex items-center gap-2 text-zinc-700">
                      <Switch
                        checked={isOn}
                        disabled={saving}
                        label={`Auto-assign in ${name}`}
                        onChange={() =>
                          isOn ? void save(name, { autoAssign: withoutName(rules.autoAssign, name) }) : setConfirming(name)
                        }
                      />
                      <span aria-hidden>Auto-assign</span>
                    </div>
                    <div className="flex items-center gap-2 text-zinc-700">
                      <Switch
                        checked={mayNotify(rules, repo)}
                        disabled={saving}
                        label={`Notify me about ${name}`}
                        onChange={() => void save(name, { notify: toggleId(rules.notify ?? names, name) })}
                      />
                      <span aria-hidden>Notify me</span>
                    </div>
                  </div>
                  {saveError?.name === name && <ErrorText>Not saved: {saveError.message}</ErrorText>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <AutoAssignLog />

      {confirming && (
        <ConfirmAutoAssign
          name={confirming}
          onClose={() => setConfirming(null)}
          onConfirm={() => {
            setConfirming(null);
            void save(confirming, { autoAssign: [...withoutName(rules.autoAssign, confirming), confirming] });
          }}
        />
      )}
    </div>
  );
};
