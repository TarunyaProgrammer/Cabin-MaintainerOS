import React from 'react';
import type { IssueChange, IssueItem } from '@cabin/shared';
import { commonRequesters, coverage, hasLabel, isLogin, labelChanges } from '../../lib/issues';
import { repoId, sameId } from '../../lib/repos';
import { OptionPicker, common } from './OptionPicker';

export interface ChangePickerProps {
  items: IssueItem[];
  onChanges: (changes: IssueChange[]) => void;
}

export const formatDue = (iso: string): string =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(iso));

export const LabelPicker: React.FC<ChangePickerProps> = ({ items, onChanges }) => (
  <OptionPicker
    items={items}
    placeholder="Find a label"
    emptyText="There are no labels to pick."
    options={(sources) =>
      common(sources.map((source) => source.labels), (label) => label.name).map(({ name }) => ({
        id: name,
        text: name,
        state: coverage(items, (item) => hasLabel(item, name)),
      }))
    }
    onApply={(add, remove) => onChanges(labelChanges(add, remove))}
  />
);

export const AssigneePicker: React.FC<ChangePickerProps> = ({ items, onChanges }) => (
  <OptionPicker
    items={items}
    placeholder="Find or type a login"
    emptyText="Type a login to assign somebody."
    custom={(query) => {
      const login = query.replace(/^@/, '');
      return isLogin(login) ? { id: login, text: `Assign @${login}`, state: 'none' } : null;
    }}
    options={(sources) => {
      // GitHub lists only people with access to the repository. Whoever asked in a comment can be assigned too.
      const requesters = commonRequesters(items).map((login) => ({ login }));
      const people = [...requesters, ...common(sources.map((source) => source.assignable), (person) => person.login)];
      return people
        .filter((person, i) => people.findIndex((other) => sameId(other.login, person.login)) === i)
        .map(({ login }) => ({
          id: login,
          text: login,
          hint: requesters.some((person) => sameId(person.login, login)) ? 'asked for it' : undefined,
          state: coverage(items, (item) => item.assignees.some((person) => sameId(person.login, login))),
        }));
    }}
    onPick={({ id, state }) =>
      onChanges([state === 'all' ? { type: 'unassign', login: id } : { type: 'assign', login: id, overrideLimit: false }])
    }
  />
);

export const MilestonePicker: React.FC<ChangePickerProps> = ({ items, onChanges }) => (
  <OptionPicker
    items={items}
    placeholder="Find a milestone"
    emptyText="This repository has no open milestones."
    options={([source]) =>
      source.milestones.length === 0
        ? []
        : [
            { id: '', text: 'No milestone', state: coverage(items, (item) => item.milestone === null) },
            ...source.milestones.map(({ number, title, dueOn }) => ({
              id: String(number),
              text: title,
              hint: dueOn ? `due ${formatDue(dueOn)}` : undefined,
              state: coverage(items, (item) => item.milestone?.number === number),
            })),
          ]
    }
    onPick={({ id }) => onChanges([{ type: 'set_milestone', milestone: id ? Number(id) : null }])}
  />
);

/** Milestone numbers differ between repositories, so they can only be set for issues of one. */
export const isOneRepository = (items: IssueItem[]): boolean =>
  new Set(items.map((item) => repoId(item).toLowerCase())).size === 1;
