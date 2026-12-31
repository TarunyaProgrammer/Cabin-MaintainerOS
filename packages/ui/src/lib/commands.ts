import type { InboxItem, IssueItem, RepoOverview } from '@cabin/shared';
import { itemKey } from './inbox';
import type { Person } from './stats';
import { repoId } from './repos';

export type CommandGroup = 'Page' | 'Action' | 'Repository' | 'Pull request' | 'Issue' | 'Person';

export type CommandTarget =
  | { type: 'page'; to: string }
  | { type: 'action'; action: 'refresh' | 'shortcuts' | 'star' | 'new_issue'; repository?: string }
  | { type: 'repository'; id: string }
  | { type: 'pull'; item: InboxItem }
  | { type: 'issue'; item: IssueItem }
  | { type: 'person'; login: string };

export interface Command {
  id: string;
  group: CommandGroup;
  label: string;
  hint: string;
  target: CommandTarget;
}

export const pullCommands = (items: InboxItem[]): Command[] =>
  items.map((item) => ({
    id: `pull:${itemKey(item)}`,
    group: 'Pull request',
    label: item.title,
    hint: `${item.repo} #${item.number} by ${item.author}`,
    target: { type: 'pull', item },
  }));

export const issueCommands = (items: IssueItem[]): Command[] =>
  items.map((item) => ({
    id: `issue:${itemKey(item)}`,
    group: 'Issue',
    label: item.title,
    hint: `${item.repo} #${item.number}`,
    target: { type: 'issue', item },
  }));

export const repositoryCommands = (repositories: RepoOverview[]): Command[] =>
  repositories.map((repo) => ({
    id: `repo:${repoId(repo).toLowerCase()}`,
    group: 'Repository',
    label: repoId(repo),
    hint: 'Open on GitHub',
    target: { type: 'repository', id: repoId(repo) },
  }));

export const personCommands = (people: Person[], items: InboxItem[]): Command[] =>
  people.map((person) => {
    const open = items.filter((item) => item.author.toLowerCase() === person.login.toLowerCase()).length;
    return {
      id: `person:${person.login.toLowerCase()}`,
      group: 'Person',
      label: person.login,
      hint: open > 0 ? `Show ${open} open in the inbox` : 'Open profile on GitHub',
      target: { type: 'person', login: person.login },
    };
  });

const MAX_RECENT = 6;

export const parseRecent = (raw: string | null): string[] => {
  try {
    const value: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
};

export const addRecent = (recent: string[], id: string): string[] =>
  [id, ...recent.filter((other) => other !== id)].slice(0, MAX_RECENT);
