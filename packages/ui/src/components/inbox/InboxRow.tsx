import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ExternalLink, Loader2 } from 'lucide-react';
import type { InboxItem } from '@cabin/shared';
import type { PendingAction, RowResult } from '../../inbox-store';
import { relativeAge, repositoryName } from '../../lib/inbox';
import { fromInbox, reviewPath } from '../../lib/routes';
import { openPullRequest } from './open-pull-request';
import { ResultMessage } from './ResultMessage';

const PENDING_TEXT: Record<PendingAction, string> = {
  approve_ci: 'Approving…',
  merge: 'Merging…',
  rerun: 'Restarting…',
};

const BUTTON_SIZE = 'ui-focus !px-3.5 !py-2 whitespace-nowrap';

interface InboxRowProps {
  item: InboxItem;
  rowKey: string;
  now: number;
  selected: boolean;
  tabbable: boolean;
  pending?: PendingAction;
  result?: RowResult;
  /** The action succeeded and newer data has not arrived yet. */
  finished: boolean;
  /** Replaces the primary action for updates that are merged together. */
  checkbox?: { checked: boolean; disabled: boolean; onChange: () => void };
  onSelect: () => void;
  onApprove: () => void;
  onMerge: () => void;
  onRerun: () => void;
  onDismiss: () => void;
}

export const InboxRow: React.FC<InboxRowProps> = ({
  item,
  rowKey,
  now,
  selected,
  tabbable,
  pending,
  result,
  finished,
  checkbox,
  onSelect,
  onApprove,
  onMerge,
  onRerun,
  onDismiss,
}) => {
  const navigate = useNavigate();
  const path = reviewPath(item.owner, item.repo, item.number);
  const name = `${repositoryName(item)} #${item.number}`;

  const primaryAction = () => {
    if (item.nextAction === 'approve_ci' || item.nextAction === 'merge') {
      const approve = item.nextAction === 'approve_ci';
      return (
        <button
          type="button"
          onClick={approve ? onApprove : onMerge}
          aria-label={`${approve ? 'Approve CI for' : 'Merge'} ${name}`}
          className={`ui-button-primary ${BUTTON_SIZE}`}
        >
          {approve ? 'Approve CI…' : 'Merge…'}
        </button>
      );
    }
    const review = item.nextAction === 'review';
    return (
      <Link
        to={path}
        state={fromInbox}
        aria-label={`${review ? 'Review' : 'Open'} ${name}`}
        className={`${review ? 'ui-button-primary' : 'ui-button-secondary'} ${BUTTON_SIZE}`}
      >
        {review ? 'Review' : 'Open'}
      </Link>
    );
  };

  return (
    <li
      data-row={rowKey}
      tabIndex={tabbable ? 0 : -1}
      onFocus={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target === event.currentTarget && !event.repeat) {
          navigate(path, { state: fromInbox });
        }
      }}
      className={`flex items-start gap-3 px-5 py-3 scroll-mt-44 scroll-mb-4 first:rounded-t-3xl last:rounded-b-3xl outline-none transition-colors motion-reduce:transition-none hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brandGreen ${
        selected ? 'bg-slate-50' : ''
      }`}
    >
      {checkbox && (
        <input
          type="checkbox"
          checked={checkbox.checked}
          disabled={checkbox.disabled}
          onChange={checkbox.onChange}
          aria-label={`Select ${name}`}
          className="ui-focus mt-0.5 h-4 w-4 shrink-0 accent-brandGreen"
        />
      )}

      <div className="min-w-0 flex-1 space-y-0.5">
        <Link
          to={path}
          state={fromInbox}
          className="ui-focus rounded line-clamp-2 break-words text-[13px] font-semibold text-slate-900 hover:text-brandGreen"
        >
          <bdi>{item.title}</bdi>
        </Link>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600">
          <button
            type="button"
            onClick={() => openPullRequest(item)}
            title="Open on GitHub"
            className="ui-focus inline-flex min-w-0 items-center gap-1 rounded hover:text-brandGreen"
          >
            <span className="truncate">{name}</span>
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
          </button>
          <span className="inline-flex min-w-0 items-center gap-1.5">
            {item.authorAvatarUrl && (
              <img src={item.authorAvatarUrl} alt="" className="h-4 w-4 shrink-0 rounded-full bg-slate-200" />
            )}
            <span className="truncate">{item.author}</span>
            {item.isFirstTimeContributor && (
              <span className="shrink-0 rounded-full bg-brandGreenLight px-2 font-medium text-brandGreenHover">
                First-time contributor
              </span>
            )}
          </span>
          <time dateTime={item.createdAt} title={`Opened ${new Date(item.createdAt).toLocaleString()}`}>
            {relativeAge(item.createdAt, now)}
          </time>
          <span className="tabular-nums" title={`${item.changedFileCount} changed files`}>
            <span className="text-emerald-700">+{item.additions.toLocaleString()}</span>{' '}
            <span className="text-rose-700">-{item.deletions.toLocaleString()}</span>
          </span>
          {item.closingIssues.length > 0 && (
            <span>Closes {item.closingIssues.map((number) => `#${number}`).join(', ')}</span>
          )}
        </div>
        <p className="text-xs text-slate-700 break-words">{item.nextActionReason}</p>
        {result && <ResultMessage result={result} onDismiss={onDismiss} />}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 pt-0.5">
        {pending ? (
          <span className="inline-flex items-center gap-2 py-2 text-xs font-semibold text-slate-600">
            <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            {PENDING_TEXT[pending]}
          </span>
        ) : (
          !finished && (
            <>
              {item.ciStatus === 'failed' && (
                <button
                  type="button"
                  onClick={onRerun}
                  aria-label={`Re-run failed checks for ${name}`}
                  className={`ui-button-secondary ${BUTTON_SIZE}`}
                >
                  Re-run failed checks
                </button>
              )}
              {!checkbox && primaryAction()}
            </>
          )
        )}
      </div>
    </li>
  );
};
