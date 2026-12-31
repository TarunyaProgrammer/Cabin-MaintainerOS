import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Clock, Loader2 } from 'lucide-react';
import type { InboxItem } from '@cabin/shared';
import type { PendingAction, RowResult } from '../../inbox-store';
import { relativeAge, repositoryName, rowNote } from '../../lib/inbox';
import { fromInbox, reviewPath } from '../../lib/routes';
import { ReviewHint } from '../review-jobs/ReviewHint';
import { SelectableAvatar } from '../review-jobs/SelectableAvatar';
import { toggleOnKey, type RowSelection } from '../review-jobs/useReviewSelection';
import { Avatar } from '../ui/Avatar';
import { NoteButton, useNote } from './NoteButton';
import { openPullRequest } from './open-pull-request';
import { ResultMessage } from './ResultMessage';
import { SnoozeMenu } from './SnoozeMenu';

const PENDING_TEXT: Record<PendingAction, string> = {
  approve_ci: 'Approving…',
  merge: 'Merging…',
  rerun: 'Restarting…',
};

const BUTTON_SIZE = '!px-4 !py-1.5 whitespace-nowrap';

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
  /** For AI reviews. Never together with `checkbox`, which merges. */
  selection?: RowSelection;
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
  selection,
  onSelect,
  onApprove,
  onMerge,
  onRerun,
  onDismiss,
}) => {
  const navigate = useNavigate();
  const note = useNote(item);
  const path = reviewPath(item.owner, item.repo, item.number);
  const name = `${repositoryName(item)} #${item.number}`;
  const reason = rowNote(item);
  const size = `${item.changedFileCount} changed ${item.changedFileCount === 1 ? 'file' : 'files'}, +${item.additions.toLocaleString()} -${item.deletions.toLocaleString()}`;
  const closes = item.closingIssues.length > 0 ? `\nCloses ${item.closingIssues.map((number) => `#${number}`).join(', ')}` : '';

  const primaryAction = () => {
    if (item.nextAction === 'approve_ci' || item.nextAction === 'merge') {
      const approve = item.nextAction === 'approve_ci';
      return (
        <button
          type="button"
          onClick={approve ? onApprove : onMerge}
          aria-label={`${approve ? 'Approve CI for' : 'Merge'} ${name}`}
          className={`ui-button-row ${BUTTON_SIZE}`}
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
        className={`${review ? 'ui-button-row' : 'ui-button-secondary'} ${BUTTON_SIZE}`}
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
        toggleOnKey(event, selection);
      }}
      className={`ui-row group/row flex items-center gap-4 px-5 py-3.5 scroll-mt-44 scroll-mb-4 first:rounded-t-panel last:rounded-b-panel outline-none transition-colors hover:bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink ${
        selected || selection?.checked ? 'bg-surface' : ''
      }`}
    >
      {checkbox && (
        <input
          type="checkbox"
          checked={checkbox.checked}
          disabled={checkbox.disabled}
          onChange={checkbox.onChange}
          aria-label={`Select ${name} for merging`}
          className="ui-focus h-4 w-4 shrink-0"
        />
      )}

      {selection ? (
        <span className="inline-flex">
          <SelectableAvatar login={item.author} url={item.authorAvatarUrl} name={name} selection={selection} />
        </span>
      ) : (
        <Avatar login={item.author} url={item.authorAvatarUrl} size={32} />
      )}

      <div className="min-w-0 flex-1 space-y-0.5">
        <Link
          to={path}
          state={fromInbox}
          title={`${size}${closes}`}
          className="ui-focus rounded line-clamp-2 break-words text-sm text-zinc-900 underline-offset-4 hover:underline"
        >
          <bdi>{item.title}</bdi>
        </Link>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-600">
          <button
            type="button"
            onClick={() => openPullRequest(item)}
            title={`Open ${name} on GitHub`}
            className="ui-focus inline-flex min-w-0 items-center gap-1 rounded hover:text-zinc-900"
          >
            <span className="truncate">
              {item.repo} #{item.number}
            </span>
            <ArrowUpRight className="ui-reveal h-3 w-3 shrink-0" strokeWidth={1.5} aria-hidden />
          </button>
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <span className="truncate">{item.author}</span>
            {item.isFirstTimeContributor && (
              <span className="shrink-0 rounded-full border border-zinc-400 px-2 leading-[18px] text-zinc-700">
                First time
              </span>
            )}
          </span>
          <time dateTime={item.createdAt} title={`Opened ${new Date(item.createdAt).toLocaleString()}`}>
            {relativeAge(item.createdAt, now)}
          </time>
          <ReviewHint item={item} headSha={item.headSha} />
        </div>
        {reason && <p className={`break-words ${item.ciStatus === 'failed' ? 'text-rose-700' : 'text-zinc-700'}`}>{reason}</p>}
        {note && (
          <p className="whitespace-pre-wrap break-words border-l border-zinc-400 pl-3 text-zinc-700 select-text">
            <span className="sr-only">Your note: </span>
            {note}
          </p>
        )}
        {result && <ResultMessage result={result} onDismiss={onDismiss} />}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        {pending ? (
          <span className="inline-flex items-center gap-2 py-2 text-zinc-700">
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
        <span className="ui-reveal order-first flex">
          <NoteButton item={item} />
          <SnoozeMenu item={item} className="ui-icon-button">
            <Clock className="h-4 w-4" strokeWidth={1.4} aria-hidden />
          </SnoozeMenu>
        </span>
      </div>
    </li>
  );
};
