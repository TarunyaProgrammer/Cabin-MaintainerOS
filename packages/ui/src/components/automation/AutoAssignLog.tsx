import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ActionResult, AutoAssignment } from '@cabin/shared';
import { errorMessage } from '../../lib/errors';
import { repositoryName } from '../../lib/inbox';
import { issuePath } from '../../lib/routes';
import { ErrorText, listClass, smallSecondary } from './parts';

const SHOWN = 20;

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

const LogRow: React.FC<{ entry: AutoAssignment }> = ({ entry }) => {
  const { id, ref, title, login, status, message, canAssign, at } = entry;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const issue = `#${ref.number}`;

  const act = async (call: () => Promise<ActionResult>) => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await call());
    } catch (err) {
      setResult({ ok: false, message: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="space-y-2 px-5 py-3.5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-[12rem] flex-1 space-y-0.5 break-words">
          <Link to={issuePath(ref)} className="ui-focus text-sm text-zinc-900 underline-offset-4 hover:underline">
            {issue} <bdi>{title}</bdi>
          </Link>
          <p className={status === 'failed' ? 'text-rose-700' : 'text-zinc-700'}>{message}</p>
          <p className="text-xs text-zinc-600">
            {repositoryName(ref)}, <time dateTime={at}>{formatTime(at)}</time>
          </p>
        </div>
        {status === 'assigned' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void act(() => window.electronAPI.undoAutoAssignment(id))}
            aria-label={`Undo: unassign @${login} from ${issue}`}
            className={smallSecondary}
          >
            {busy ? 'Undoing…' : 'Undo'}
          </button>
        )}
        {status === 'needs_you' && canAssign && login && !result?.ok && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void act(() =>
                window.electronAPI.assignClaim({
                  owner: ref.owner,
                  repo: ref.repo,
                  number: ref.number,
                  login,
                  overrideLimit: canAssign === 'over_limit',
                })
              )
            }
            aria-label={`Assign @${login} to ${issue}${canAssign === 'over_limit' ? ', past your limit' : ''}`}
            className={smallSecondary}
          >
            {busy ? 'Assigning…' : canAssign === 'over_limit' ? 'Assign anyway' : `Assign @${login}`}
          </button>
        )}
      </div>
      <div role="status">{result?.ok && status === 'needs_you' && <p className="text-zinc-900">{result.message}</p>}</div>
      {result && !result.ok && <ErrorText>{result.message}</ErrorText>}
    </li>
  );
};

export const AutoAssignLog: React.FC = () => {
  const [entries, setEntries] = useState<AutoAssignment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const load = () => {
    setError(null);
    window.electronAPI.getAutoAssignments().then(setEntries, (err) => setError(errorMessage(err)));
  };
  useEffect(() => {
    load();
    return window.electronAPI.onAutoAssignmentsUpdated(setEntries);
  }, []);

  const isWaiting = (entry: AutoAssignment) => entry.status === 'needs_you';
  const waiting = entries?.filter(isWaiting) ?? [];
  const sorted = [...waiting, ...(entries?.filter((entry) => !isWaiting(entry)) ?? [])];
  const shown = showAll ? sorted : sorted.slice(0, SHOWN);

  return (
    <section aria-labelledby="auto-assign-recent" className="space-y-4">
      <h2 id="auto-assign-recent" className="ui-section-title">
        Recent
        {waiting.length > 0 && (
          <span className="ml-2 text-[13px] text-zinc-600">{waiting.length === 1 ? '1 needs' : `${waiting.length} need`} you</span>
        )}
      </h2>
      {error ? (
        <div className="space-y-3">
          <ErrorText>{error}</ErrorText>
          <button type="button" onClick={load} className={smallSecondary}>
            Try again
          </button>
        </div>
      ) : !entries ? (
        <div role="status" className="ui-skeleton h-4 w-1/2">
          <span className="sr-only">Loading</span>
        </div>
      ) : sorted.length === 0 ? (
        <p className="text-zinc-600">Nothing yet. Assignments Cabin makes appear here, and you can undo each one.</p>
      ) : (
        <>
          <ul className={listClass}>
            {shown.map((entry) => (
              <LogRow key={entry.id} entry={entry} />
            ))}
          </ul>
          {sorted.length > shown.length && (
            <button type="button" onClick={() => setShowAll(true)} className="ui-text-button">
              Show all {sorted.length}
            </button>
          )}
        </>
      )}
    </section>
  );
};
