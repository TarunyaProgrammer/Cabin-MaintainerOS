import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CircleDot, FolderGit2, GitPullRequest, Keyboard, Plus, RefreshCw, Search, Star, User, type LucideIcon } from 'lucide-react';
import { refreshEverything, useOpenItem } from '../../hooks';
import { useInboxStore } from '../../inbox-store';
import { useIssuesStore } from '../../issues-store';
import { useNewIssueStore } from '../../new-issue-store';
import {
  addRecent,
  issueCommands,
  parseRecent,
  personCommands,
  pullCommands,
  repositoryCommands,
  type Command,
} from '../../lib/commands';
import { fuzzyRank } from '../../lib/fuzzy';
import { openOnGitHub, openProfile } from '../../lib/github';
import { NO_FILTERS, repositoryName } from '../../lib/inbox';
import { isStarred } from '../../lib/repos';
import { issuePath } from '../../lib/routes';
import { peopleOf } from '../../lib/stats';
import { useWorkspaceStore } from '../../workspace-store';
import { NAVIGATION } from './navigation';

const RECENT_KEY = 'cabin.recentCommands';
const MAX_RESULTS = 40;

interface CommandPaletteProps {
  onClose: () => void;
  onShortcuts: () => void;
}

/** The repository in view: the one of the open review, or of the selected inbox row. */
const useCurrentRepository = (): string | null => {
  const { pathname } = useLocation();
  const items = useInboxStore((state) => state.snapshot?.items);
  const selectedKey = useInboxStore((state) => state.selectedKey);
  const review = /^\/review\/([^/]+)\/([^/]+)\//.exec(pathname);
  if (review) return `${decodeURIComponent(review[1])}/${decodeURIComponent(review[2])}`;
  if (pathname !== '/inbox' || !selectedKey) return null;
  const item = items?.find((other) => `${repositoryName(other)}#${other.number}`.toLowerCase() === selectedKey);
  return item ? repositoryName(item) : null;
};

const iconOf = (command: Command): LucideIcon => {
  const { target } = command;
  switch (target.type) {
    case 'page':
      return NAVIGATION.find((entry) => entry.to === target.to)?.icon ?? Search;
    case 'repository':
      return FolderGit2;
    case 'pull':
      return GitPullRequest;
    case 'issue':
      return CircleDot;
    case 'person':
      return User;
    case 'action':
      return { refresh: RefreshCw, shortcuts: Keyboard, star: Star, new_issue: Plus }[target.action];
  }
};

export const CommandPalette: React.FC<CommandPaletteProps> = ({ onClose, onShortcuts }) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const listId = useId();
  const navigate = useNavigate();
  const openItem = useOpenItem();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [recent] = useState(() => parseRecent(localStorage.getItem(RECENT_KEY)));

  const items = useInboxStore((state) => state.snapshot?.items);
  const issues = useIssuesStore((state) => state.snapshot?.items);
  const overview = useWorkspaceStore((state) => state.overview);
  const prefs = useWorkspaceStore((state) => state.prefs);
  const current = useCurrentRepository();

  const commands = useMemo<Command[]>(() => {
    const actions: Command[] = [
      { id: 'action:new_issue', group: 'Action', label: 'New issue', hint: 'c on the issues page', target: { type: 'action', action: 'new_issue' } },
      { id: 'action:refresh', group: 'Action', label: 'Sync with GitHub', hint: '⌘R', target: { type: 'action', action: 'refresh' } },
      { id: 'action:shortcuts', group: 'Action', label: 'Show keyboard shortcuts', hint: '?', target: { type: 'action', action: 'shortcuts' } },
    ];
    if (current) {
      actions.unshift({
        id: 'action:star',
        group: 'Action',
        label: `${isStarred(prefs, current) ? 'Unstar' : 'Star'} ${current}`,
        hint: 'Only in Cabin',
        target: { type: 'action', action: 'star', repository: current },
      });
    }
    return [
      ...NAVIGATION.map<Command>((entry) => ({
        id: `page:${entry.to}`,
        group: 'Page',
        label: entry.name,
        hint: `g ${entry.key}`,
        target: { type: 'page', to: entry.to },
      })),
      ...actions,
      ...pullCommands(items ?? []),
      ...issueCommands(issues ?? []),
      ...repositoryCommands(overview?.repositories ?? []),
      ...personCommands(peopleOf(overview?.pullHistory ?? []), items ?? []),
    ];
  }, [items, issues, overview, prefs, current]);

  const results = useMemo(
    () =>
      fuzzyRank(commands, query, (command) => ({ id: command.id, text: `${command.label} ${command.hint}` }), recent).slice(
        0,
        MAX_RESULTS
      ),
    [commands, query, recent]
  );

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, listId]);

  const run = (command: Command) => {
    localStorage.setItem(RECENT_KEY, JSON.stringify(addRecent(recent, command.id)));
    onClose();
    const { target } = command;
    switch (target.type) {
      case 'page':
        return navigate(target.to);
      case 'repository':
        return openOnGitHub(target.id);
      case 'pull':
        return openItem(target.item);
      case 'issue':
        return navigate(issuePath(target.item));
      case 'person': {
        const hasOpen = items?.some((item) => item.author.toLowerCase() === target.login.toLowerCase());
        if (!hasOpen) return openProfile(target.login);
        useInboxStore.getState().setFilters({ ...NO_FILTERS, search: `@${target.login}` });
        return navigate('/inbox');
      }
      case 'action':
        if (target.action === 'refresh') refreshEverything();
        else if (target.action === 'shortcuts') onShortcuts();
        else if (target.action === 'new_issue') {
          useNewIssueStore.getState().show();
          navigate('/issues');
        } else if (target.repository) void useWorkspaceStore.getState().toggleStar(target.repository);
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    const last = results.length - 1;
    const next: Partial<Record<string, number>> = {
      ArrowDown: active >= last ? 0 : active + 1,
      ArrowUp: active <= 0 ? last : active - 1,
      PageDown: Math.min(last, active + 8),
      PageUp: Math.max(0, active - 8),
    };
    const target = next[event.key];
    if (target !== undefined) {
      event.preventDefault();
      setActive(Math.max(0, target));
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (results[active]) run(results[active]);
    } else if (event.key === 'Tab') {
      event.preventDefault();
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-label="Search or jump to"
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="ui-popover ui-dialog mx-auto mb-auto mt-[12vh] w-[min(40rem,calc(100vw-2rem))] overflow-hidden p-0 backdrop:bg-ink/25"
    >
      <div className="flex items-center gap-3 p-2.5">
        <span className="ui-disc h-10 w-10">
          <Search className="h-4 w-4" strokeWidth={1.4} aria-hidden />
        </span>
        <input
          type="text"
          role="combobox"
          autoFocus
          aria-expanded={results.length > 0}
          aria-controls={listId}
          aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          aria-label="Search pages, repositories, pull requests, issues and people"
          placeholder="Search pages, pull requests, issues, people"
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          className="h-10 min-w-0 flex-1 bg-transparent text-[17px] text-zinc-900 outline-none placeholder:text-zinc-500"
        />
        <kbd className="ui-kbd mr-2">esc</kbd>
      </div>
      <ul id={listId} role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto border-t border-line p-1.5">
        {results.map((command, index) => {
          const Icon = iconOf(command);
          const isActive = index === active;
          const isRecent = !query.trim() && recent.includes(command.id);
          return (
            <li
              key={command.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={isActive}
              onMouseMove={() => setActive(index)}
              onClick={() => run(command)}
              className={`flex h-10 cursor-pointer items-center gap-3 rounded-full px-3.5 ${isActive ? 'bg-ink text-onInk' : 'text-zinc-800'}`}
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={1.4} aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                <bdi>{command.label}</bdi>
              </span>
              <span className={`max-w-[45%] shrink-0 truncate text-xs ${isActive ? 'text-onInkMuted' : 'text-zinc-600'}`}>
                {isRecent ? 'Recent' : command.group === 'Page' || command.group === 'Action' ? command.hint : `${command.group}, ${command.hint}`}
              </span>
            </li>
          );
        })}
      </ul>
      {results.length === 0 && (
        <p role="status" className="px-5 pb-5 pt-3 text-zinc-600">
          Nothing matches "{query}". Try a repository, a title, #number or a login.
        </p>
      )}
    </dialog>
  );
};
