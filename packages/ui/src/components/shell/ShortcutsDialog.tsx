import React from 'react';
import { Dialog } from '../inbox/Dialog';
import { NAVIGATION } from './navigation';

const GROUPS: { title: string; rows: [string[], string][] }[] = [
  {
    title: 'Anywhere',
    rows: [
      [['⌘', 'K'], 'Search or jump to'],
      [['⌘', 'R'], 'Sync with GitHub'],
      [['⌘', 'B'], 'Collapse or expand the sidebar'],
      [['?'], 'Show this list'],
    ],
  },
  { title: 'Go to', rows: NAVIGATION.map((entry) => [['g', entry.key], entry.name]) },
  {
    title: 'Inbox',
    rows: [
      [['j'], 'Next pull request'],
      [['k'], 'Previous pull request'],
      [['Enter'], 'Open the review'],
      [['x'], 'Select for an AI review'],
      [['r'], 'Refresh'],
    ],
  },
  {
    title: 'Issues',
    rows: [
      [['j'], 'Next issue'],
      [['k'], 'Previous issue'],
      [['Enter'], 'Open the issue'],
      [['r'], 'Reply'],
      [['x'], 'Select'],
      [['c'], 'New issue'],
    ],
  },
  {
    title: 'Repository lists',
    rows: [
      [['⌥', '↑'], 'Move up'],
      [['⌥', '↓'], 'Move down'],
    ],
  },
];

export const ShortcutsDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <Dialog
    title="Keyboard shortcuts"
    onClose={onClose}
    footer={
      <button type="button" onClick={onClose} className="ui-button-secondary">
        Close
      </button>
    }
  >
    <div className="grid gap-x-10 gap-y-5 sm:grid-cols-2">
      {GROUPS.map((group) => (
        <section key={group.title}>
          <h3 className="mb-1.5 text-zinc-900">{group.title}</h3>
          <dl className="space-y-1.5">
            {group.rows.map(([keys, action]) => (
              <div key={action} className="flex items-center justify-between gap-3">
                <dt className="text-zinc-700">{action}</dt>
                <dd className="flex gap-1">
                  {keys.map((key) => (
                    <kbd key={key} className="ui-kbd">
                      {key}
                    </kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  </Dialog>
);
