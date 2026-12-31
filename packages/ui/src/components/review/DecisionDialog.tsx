import React, { useState } from 'react';
import { errorMessage } from '../../lib/errors';
import { Dialog } from '../inbox/Dialog';
import { Markdown } from '../Markdown';

export type DecisionKind = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT' | 'RESOLVE_LOCALLY';

const TEXT: Record<DecisionKind, { title: string; submit: string; note: string }> = {
  APPROVE: { title: 'Approve this pull request', submit: 'Approve', note: 'Posted on GitHub as an approving review.' },
  REQUEST_CHANGES: {
    title: 'Request changes',
    submit: 'Request changes',
    note: 'Posted on GitHub as a review that asks for changes.',
  },
  COMMENT: { title: 'Comment', submit: 'Comment', note: 'Posted on GitHub without a decision.' },
  RESOLVE_LOCALLY: {
    title: 'Resolve locally',
    submit: 'Resolve locally',
    note: 'Moves this pull request to your history. Nothing is sent to GitHub.',
  },
};

interface DecisionDialogProps {
  kind: DecisionKind;
  draft: string;
  /** Rejects when the decision was not accepted; the text is then kept. */
  onSubmit: (comment: string) => Promise<void>;
  onClose: () => void;
}

export const DecisionDialog: React.FC<DecisionDialogProps> = ({ kind, draft, onSubmit, onClose }) => {
  const [comment, setComment] = useState(draft);
  const [preview, setPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { title, submit, note } = TEXT[kind];

  const send = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(comment);
    } catch (err) {
      setError(errorMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      title={title}
      wide
      onClose={() => {
        if (!submitting) onClose();
      }}
      footer={
        <>
          <button type="button" disabled={submitting} onClick={onClose} className="ui-button-secondary">
            Cancel
          </button>
          <button type="button" disabled={submitting} onClick={() => void send()} className="ui-button-primary">
            {submitting ? 'Sending…' : submit}
          </button>
        </>
      }
    >
      <div className="flex items-center justify-between gap-4">
        <p className="text-zinc-700">{note}</p>
        <div role="group" aria-label="Editor" className="ui-segmented">
          <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>
            Write
          </button>
          <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>
            Preview
          </button>
        </div>
      </div>
      {preview ? (
        <div className="min-h-[min(300px,40vh)] rounded-2xl border border-zinc-200 px-4 py-3">
          {comment.trim() ? <Markdown>{comment}</Markdown> : <span className="text-zinc-600">Nothing to preview</span>}
        </div>
      ) : (
        <textarea
          aria-label="Comment, in Markdown"
          disabled={submitting}
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder={kind === 'RESOLVE_LOCALLY' ? 'Note (optional)' : 'Write a comment'}
          className="ui-input block min-h-[min(300px,40vh)] w-full select-text font-mono leading-relaxed"
        />
      )}
      {error && (
        <p role="alert" className="break-words text-rose-700">
          Not submitted: {error}
        </p>
      )}
    </Dialog>
  );
};
