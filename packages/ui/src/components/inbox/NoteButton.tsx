import React, { useState } from 'react';
import { StickyNote } from 'lucide-react';
import type { ItemRef } from '@cabin/shared';
import { itemKey, repositoryName } from '../../lib/inbox';
import { useWorkspaceStore } from '../../workspace-store';
import { Popover } from '../ui/Popover';

const noteKey = (ref: ItemRef): string => `${repositoryName(ref)}#${ref.number}`;

export const useNote = (ref: ItemRef): string =>
  useWorkspaceStore((state) => state.notes.find((note) => note.key.toLowerCase() === itemKey(ref))?.body ?? '');

const NoteForm: React.FC<{ item: ItemRef; saved: string; close: () => void }> = ({ item, saved, close }) => {
  const saveNote = useWorkspaceStore((state) => state.saveNote);
  const [body, setBody] = useState(saved);
  return (
    <form
      className="space-y-2 p-2"
      onSubmit={(event) => {
        event.preventDefault();
        void saveNote(noteKey(item), body.trim()).then((ok) => {
          if (ok) close();
        });
      }}
    >
      <label className="block text-xs text-zinc-700">
        Private note, only stored on this computer
        <textarea
          autoFocus
          rows={4}
          maxLength={5000}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          className="ui-input mt-1 w-full select-text resize-y"
        />
      </label>
      <button type="submit" disabled={body.trim() === saved} className="ui-button-primary w-full">
        {saved && !body.trim() ? 'Delete note' : 'Save note'}
      </button>
    </form>
  );
};

export const NoteButton: React.FC<{ item: ItemRef }> = ({ item }) => {
  const saved = useNote(item);
  const name = `${repositoryName(item)} #${item.number}`;
  return (
    <Popover
      label={`Note on ${name}`}
      kind="dialog"
      width={300}
      trigger={(props) => (
        <button type="button" {...props} aria-label={`${saved ? 'Edit' : 'Add'} private note on ${name}`} title="Private note" className="ui-icon-button">
          <StickyNote className={`h-4 w-4 ${saved ? 'fill-zinc-300' : ''}`} strokeWidth={1.4} aria-hidden />
        </button>
      )}
    >
      {(close) => <NoteForm item={item} saved={saved} close={close} />}
    </Popover>
  );
};
