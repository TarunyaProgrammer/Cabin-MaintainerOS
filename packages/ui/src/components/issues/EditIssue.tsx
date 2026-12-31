import React from 'react';
import type { IssueItem } from '@cabin/shared';
import { useIssuesStore, type IssueEdit } from '../../issues-store';
import { itemKey } from '../../lib/inbox';
import { WritePreview } from './WritePreview';

export const EditIssue: React.FC<{ item: IssueItem; edit: IssueEdit }> = ({ item, edit }) => {
  const key = itemKey(item);
  const pending = useIssuesStore((state) => state.pending[key]);
  const { setEdit, saveEdit } = useIssuesStore.getState();
  const unchanged = edit.title.trim() === edit.base.title && edit.body === edit.base.body;

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending && !unchanged && edit.title.trim()) void saveEdit(item);
      }}
    >
      <label className="block text-xs text-zinc-700">
        Title
        <input
          autoFocus
          value={edit.title}
          maxLength={256}
          onChange={(event) => setEdit(key, { ...edit, title: event.target.value })}
          className="ui-input mt-1.5 w-full"
        />
      </label>
      <WritePreview label="Text" rows={12} value={edit.body} disabled={pending === 'edit'} onChange={(body) => setEdit(key, { ...edit, body })} />
      {edit.conflict && (
        <details className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
          <summary className="ui-focus cursor-pointer rounded">Somebody changed this text meanwhile. Your version is kept above; show theirs</summary>
          <p className="mt-2 break-words">{edit.base.title}</p>
          <pre className="mt-1 max-h-60 select-text overflow-y-auto whitespace-pre-wrap break-words font-sans">{edit.base.body}</pre>
        </details>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setEdit(key, null)} className="ui-button-secondary !px-4 !py-1.5">
          Discard
        </button>
        <button type="submit" disabled={Boolean(pending) || unchanged || !edit.title.trim()} className="ui-button-primary !px-4 !py-1.5">
          {pending === 'edit' ? 'Saving…' : edit.conflict ? 'Replace their version' : 'Save'}
        </button>
      </div>
    </form>
  );
};
