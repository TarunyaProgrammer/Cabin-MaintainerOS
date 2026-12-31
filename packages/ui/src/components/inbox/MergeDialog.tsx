import React, { useState } from 'react';
import type { InboxItem, MergeMethod } from '@cabin/shared';
import { MERGE_METHODS, itemKey, parseMergeMethod, repositoryName } from '../../lib/inbox';
import { Dialog } from './Dialog';
import { PullSummary } from './PullSummary';

const STORAGE_KEY = 'cabin.mergeMethod';

const METHOD_TEXT: Record<MergeMethod, { name: string; effect: string }> = {
  squash: { name: 'Squash', effect: 'All commits become one commit on the base branch.' },
  merge: { name: 'Merge commit', effect: 'Every commit is kept, and a merge commit is added.' },
  rebase: { name: 'Rebase', effect: 'Every commit is put on top of the base branch, without a merge commit.' },
};

interface MergeDialogProps {
  /** One pull request, or several dependency updates. */
  items: InboxItem[];
  onConfirm: (method: MergeMethod, allowWithoutChecks: boolean) => void;
  onClose: () => void;
}

export const MergeDialog: React.FC<MergeDialogProps> = ({ items, onConfirm, onClose }) => {
  const [method, setMethod] = useState(() => parseMergeMethod(localStorage.getItem(STORAGE_KEY)));
  const [withoutChecks, setWithoutChecks] = useState(false);
  const single = items.length === 1 ? items[0] : null;
  const needsOverride = items.some((item) => item.ciStatus === 'unknown');
  const blocked = needsOverride && !withoutChecks;

  const confirm = () => {
    if (blocked) return;
    localStorage.setItem(STORAGE_KEY, method);
    onConfirm(method, withoutChecks);
  };

  return (
    <Dialog
      title={single ? `Merge into ${single.baseRef}?` : `Merge ${items.length} dependency updates?`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="ui-button-secondary ui-focus">
            Cancel
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={blocked}
            className="ui-button-primary ui-focus disabled:bg-slate-200 disabled:text-slate-600 disabled:shadow-none disabled:cursor-not-allowed"
          >
            {single ? 'Merge pull request' : `Merge ${items.length} updates`}
          </button>
        </>
      }
    >
      {single ? (
        <PullSummary item={single} />
      ) : (
        <ul className="max-h-52 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
          {items.map((item) => (
            <li key={itemKey(item)} className="px-4 py-2">
              <p className="font-medium text-slate-900 break-words">
                <bdi>{item.title}</bdi>
              </p>
              <p className="text-xs text-slate-600">
                {repositoryName(item)} #{item.number} into {item.baseRef}
              </p>
            </li>
          ))}
        </ul>
      )}

      <fieldset>
        <legend className="font-semibold text-slate-900 mb-1.5">Method</legend>
        <div className="space-y-1">
          {MERGE_METHODS.map((option) => (
            <label key={option} className="flex items-start gap-3 rounded-xl px-3 py-2 cursor-pointer hover:bg-slate-50">
              <input
                type="radio"
                name="merge-method"
                value={option}
                checked={method === option}
                onChange={() => setMethod(option)}
                className="ui-focus mt-1 accent-brandGreen"
              />
              <span>
                <span className="font-medium text-slate-900">{METHOD_TEXT[option].name}</span>
                <span className="block text-xs text-slate-600">{METHOD_TEXT[option].effect}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <section>
        <h3 className="font-semibold text-slate-900 mb-1">What happens</h3>
        {single ? (
          <p>
            Commit <span className="font-mono text-xs">{single.headSha.slice(0, 7)}</span> is merged into{' '}
            {single.baseRef} of {repositoryName(single)} right away. If newer commits were pushed, nothing is merged.
            {single.closingIssues.length > 0 &&
              ` Linked issues that GitHub may close: ${single.closingIssues.map((n) => `#${n}`).join(', ')}.`}
          </p>
        ) : (
          <p>
            They are merged one after another, right away. One that changed, conflicts or no longer passes its checks is
            skipped, and the others continue. You get a result for each.
          </p>
        )}
      </section>

      {needsOverride && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-amber-900">
          <p>Cabin found no check results for this commit, so it may be untested.</p>
          <label className="mt-2 flex items-center gap-2.5 font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={withoutChecks}
              onChange={(event) => setWithoutChecks(event.target.checked)}
              className="ui-focus h-4 w-4 accent-brandGreen"
            />
            Merge without checks
          </label>
        </div>
      )}
    </Dialog>
  );
};
