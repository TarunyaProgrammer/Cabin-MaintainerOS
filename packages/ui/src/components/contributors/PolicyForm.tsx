import React, { useState } from 'react';
import type { ContributorPolicy } from '@cabin/shared';
import { useContributorsStore } from '../../contributors-store';
import { errorMessage } from '../../lib/errors';

const INPUT = 'ui-input w-20 !px-3 !py-1.5';
const ROW = 'flex items-center justify-between gap-4';

export const PolicyForm: React.FC<{ policy: ContributorPolicy }> = ({ policy }) => {
  const savePolicy = useContributorsStore((state) => state.savePolicy);
  const [maxClaims, setMaxClaims] = useState(String(policy.maxActiveClaims));
  const [inactiveDays, setInactiveDays] = useState(String(policy.claimInactiveDays));
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);
  const isChanged = Number(maxClaims) !== policy.maxActiveClaims || Number(inactiveDays) !== policy.claimInactiveDays;

  const edit = (setter: (value: string) => void) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setter(event.target.value);
    setStatus('idle');
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isChanged || status === 'saving') return;
    setStatus('saving');
    setError(null);
    try {
      await savePolicy({ maxActiveClaims: Number(maxClaims), claimInactiveDays: Number(inactiveDays) });
      setStatus('saved');
    } catch (err) {
      setStatus('idle');
      setError(errorMessage(err));
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 text-zinc-800">
      <label className={ROW}>
        Issues per person
        <input type="number" required min={1} max={20} step={1} value={maxClaims} onChange={edit(setMaxClaims)} className={INPUT} />
      </label>
      <label className={ROW}>
        Quiet after, in days
        <input type="number" required min={1} max={90} step={1} value={inactiveDays} onChange={edit(setInactiveDays)} className={INPUT} />
      </label>
      <button
        type="submit"
        aria-disabled={!isChanged || status === 'saving'}
        className="ui-button-primary w-full aria-disabled:cursor-default aria-disabled:border-zinc-200 aria-disabled:bg-zinc-200 aria-disabled:text-zinc-600"
      >
        {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : 'Save limits'}
      </button>
      <span role="status" className="sr-only">{status === 'saved' ? 'Saved' : ''}</span>
      {error && (
        <p role="alert" className="break-words text-rose-800">
          Not saved: {error}
        </p>
      )}
    </form>
  );
};
