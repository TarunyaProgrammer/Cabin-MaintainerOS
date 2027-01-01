import React, { useState } from 'react';
import type { PullRequest } from '@cabin/shared';
import { errorMessage } from '../lib/errors';
import { useCabinStore } from '../store';
import { Dialog } from './inbox/Dialog';

export const ResolveLocallyDialog: React.FC<{
  review: PullRequest;
  onResolved?: () => void;
  onClose: () => void;
}> = ({ review, onResolved, onClose }) => {
  const resolveReviewLocally = useCabinStore((state) => state.resolveReviewLocally);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await resolveReviewLocally(review.repoOwner, review.repoName, review.prNumber, comment);
      onResolved?.();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <Dialog
      title="Resolve locally?"
      onClose={() => {
        if (!saving) onClose();
      }}
      footer={
        <>
          <button type="button" disabled={saving} onClick={onClose} className="ui-button-secondary">
            Cancel
          </button>
          <button type="button" disabled={saving} onClick={() => void submit()} className="ui-button-primary">
            Resolve locally
          </button>
        </>
      }
    >
      <p>
        {review.repositoryId} #{review.prNumber} leaves this queue and moves to your history. Nothing is sent to GitHub.
      </p>
      <label className="block text-zinc-900">
        Note (optional)
        <textarea
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder="Reviewed on GitHub directly"
          className="ui-input mt-1.5 min-h-[100px] w-full select-text"
        />
      </label>
      {error && (
        <p role="alert" className="text-rose-700">
          Not saved: {error}
        </p>
      )}
    </Dialog>
  );
};
