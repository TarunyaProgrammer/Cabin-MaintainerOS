import React, { useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import type { SavedReply } from '@cabin/shared';
import { useAutomationStore } from '../../automation-store';
import { PLACEHOLDER_HELP, PLACEHOLDERS, previewReply } from '../../lib/automation';
import { errorMessage } from '../../lib/errors';
import { Markdown } from '../Markdown';
import { ErrorText, Field, listClass, smallPrimary, smallSecondary } from './parts';

interface FormProps {
  reply: SavedReply;
  /** Rejects when the reply is refused. */
  onSave: (reply: SavedReply) => Promise<void>;
  onCancel: () => void;
}

const ReplyForm: React.FC<FormProps> = ({ reply, onSave, onCancel }) => {
  const [draft, setDraft] = useState(reply);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  const insert = (placeholder: string) => {
    const field = textarea.current!;
    field.focus();
    field.setRangeText(`{{${placeholder}}}`, field.selectionStart, field.selectionEnd, 'end');
    setDraft((current) => ({ ...current, body: field.value }));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave({ ...draft, title: draft.title.trim(), body: draft.body.trim() });
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label="Title" hint="Only you see this.">
        <input
          autoFocus
          required
          maxLength={80}
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          className="ui-input !py-2 w-full"
        />
      </Field>
      <Field label="Text">
        <textarea
          ref={textarea}
          required
          rows={6}
          maxLength={10_000}
          value={draft.body}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          className="ui-input block w-full resize-y leading-relaxed"
        />
      </Field>
      <div className="space-y-1.5">
        <p className="text-xs text-slate-600">Cabin fills these in. Click one to insert it:</p>
        <ul className="grid gap-x-4 gap-y-1 lg:grid-cols-2">
          {PLACEHOLDERS.map((name) => (
            <li key={name} className="flex items-baseline gap-2 text-xs text-slate-600">
              <button
                type="button"
                onClick={() => insert(name)}
                className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-800 hover:bg-slate-200"
              >
                {`{{${name}}}`}
              </button>
              {PLACEHOLDER_HELP[name]}
            </li>
          ))}
        </ul>
      </div>
      <div className="border-l-2 border-brandGreen pl-3 [&_code]:!text-xs">
        <p className="mb-1 text-xs font-semibold text-slate-500">Preview with sample values</p>
        <Markdown>{previewReply(draft.body)}</Markdown>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className={smallPrimary}>
          {saving ? 'Saving…' : 'Save reply'}
        </button>
        <button type="button" disabled={saving} onClick={onCancel} className={smallSecondary}>
          Cancel
        </button>
      </div>
    </form>
  );
};

export const Replies: React.FC = () => {
  const { replies, rules, saveReplies } = useAutomationStore();
  const [editing, setEditing] = useState<SavedReply | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const isNew = editing !== null && !replies.some((reply) => reply.id === editing.id);

  const save = async (reply: SavedReply) => {
    await saveReplies(isNew ? [...replies, reply] : replies.map((other) => (other.id === reply.id ? reply : other)));
    setEditing(null);
  };

  const remove = async (id: string) => {
    setError(null);
    try {
      await saveReplies(replies.filter((reply) => reply.id !== id));
    } catch (err) {
      setError({ id, message: errorMessage(err) });
    } finally {
      setDeleting(null);
    }
  };

  const form = editing && (
    <ReplyForm key={editing.id} reply={editing} onSave={save} onCancel={() => setEditing(null)} />
  );

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <p className="max-w-xl text-xs leading-relaxed text-slate-600">
          Texts that your rules use for comments. You can still edit each comment before you send it.
        </p>
        <button
          type="button"
          disabled={!!editing}
          onClick={() => setEditing({ id: crypto.randomUUID(), title: '', body: 'Hi {{author}}, ' })}
          className={`${smallSecondary} flex shrink-0 items-center gap-1.5`}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          New reply
        </button>
      </div>

      {isNew && <div className="rounded-xl border border-slate-200 bg-white px-4 py-4">{form}</div>}
      {replies.length === 0 && !isNew && <p className="text-xs text-slate-600">There are no saved replies yet.</p>}

      {replies.length > 0 && (
        <ul className={listClass}>
          {replies.map((reply) => {
            if (editing?.id === reply.id) {
              return (
                <li key={reply.id} className="px-4 py-4">
                  {form}
                </li>
              );
            }
            const uses = rules.filter(({ action }) => action.type === 'comment' && action.replyId === reply.id).length;
            return (
              <li key={reply.id} className="space-y-2 px-4 py-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-[13px] font-semibold text-slate-900 break-words">{reply.title}</p>
                    <p className="line-clamp-2 text-xs leading-relaxed text-slate-600 break-words">{reply.body}</p>
                    <p className="text-xs text-slate-500">
                      {uses === 0 ? 'Not used by a rule' : `Used by ${uses} ${uses === 1 ? 'rule' : 'rules'}`}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      disabled={!!editing}
                      onClick={() => setEditing(reply)}
                      aria-label={`Edit ${reply.title}`}
                      className="rounded-md px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={!!editing || uses > 0}
                      title={uses > 0 ? 'A rule uses this reply' : undefined}
                      onClick={() => setDeleting(reply.id)}
                      aria-label={`Delete ${reply.title}`}
                      className="rounded-md px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </div>
                </div>
                {deleting === reply.id && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                    Delete this reply?
                    <button type="button" autoFocus onClick={() => remove(reply.id)} className="ui-button-rose !px-3 !py-1.5">
                      Delete
                    </button>
                    <button type="button" onClick={() => setDeleting(null)} className={smallSecondary}>
                      Keep
                    </button>
                  </div>
                )}
                {error?.id === reply.id && <ErrorText>{error.message}</ErrorText>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
