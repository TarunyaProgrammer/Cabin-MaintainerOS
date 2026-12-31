import React from 'react';
import { Link } from 'react-router-dom';
import { GitPullRequest, Loader2, MessageSquare } from 'lucide-react';
import type { IssueChange, IssueItem } from '@cabin/shared';
import type { IssueResult } from '../../issues-store';
import { relativeAge } from '../../lib/inbox';
import { nextStep, waitingSince } from '../../lib/issues';
import { issuePath } from '../../lib/routes';
import { ResultMessage } from '../inbox/ResultMessage';
import { AvatarStack } from '../ui/Avatar';
import { StepButtons } from './StepButton';

export const PENDING_TEXT: Record<IssueChange['type'], string> = {
  comment: 'Sending…',
  add_labels: 'Labelling…',
  remove_labels: 'Labelling…',
  assign: 'Assigning…',
  unassign: 'Unassigning…',
  set_milestone: 'Saving…',
  close: 'Closing…',
  reopen: 'Reopening…',
  edit: 'Saving…',
};

export const Pending: React.FC<{ type: IssueChange['type'] }> = ({ type }) => (
  <span className="inline-flex items-center gap-2 text-zinc-700">
    <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
    {PENDING_TEXT[type]}
  </span>
);

export const idleText = (days: number): string =>
  days < 1 ? 'active today' : `quiet for ${days} ${days === 1 ? 'day' : 'days'}`;

interface IssueRowProps {
  item: IssueItem;
  rowKey: string;
  now: number;
  /** Shown only while issues of several repositories are listed. */
  withRepository: boolean;
  selected: boolean;
  tabbable: boolean;
  checked: boolean;
  /** Something is selected, so every checkbox is visible. */
  selecting: boolean;
  pending?: IssueChange['type'];
  result?: IssueResult;
  settled: boolean;
  onSelect: () => void;
  onOpen: () => void;
  onReply: () => void;
  onCheck: (range: boolean) => void;
  onDismiss: () => void;
}

export const IssueRow: React.FC<IssueRowProps> = ({
  item,
  rowKey,
  now,
  withRepository,
  selected,
  tabbable,
  checked,
  selecting,
  pending,
  result,
  settled,
  onSelect,
  onOpen,
  onReply,
  onCheck,
  onDismiss,
}) => {
  const step = nextStep(item);
  const since = new Date(waitingSince(item)).toISOString();
  const pulls = item.linkedPullRequests;

  return (
    <li
      data-row={rowKey}
      tabIndex={tabbable ? 0 : -1}
      aria-label={`#${item.number} ${item.title}`}
      onFocus={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target === event.currentTarget && !event.repeat) onOpen();
      }}
      onClick={(event) => {
        if (!(event.target as Element).closest('a, button, input, label') && !window.getSelection()?.toString()) onOpen();
      }}
      className={`group/row flex scroll-my-4 cursor-default items-start gap-2 py-3 pl-2 pr-4 outline-none transition-colors hover:bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink ${
        selected || checked ? 'bg-surface' : ''
      }`}
    >
      <label
        className={`-my-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center transition-opacity ${
          selecting ? '' : 'opacity-0 focus-within:opacity-100 group-hover/row:opacity-100 group-focus-visible/row:opacity-100'
        }`}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onCheck((event.nativeEvent as MouseEvent).shiftKey)}
          aria-label={`Select #${item.number}`}
          className="ui-focus h-4 w-4 cursor-pointer"
        />
      </label>

      <div className="min-w-0 flex-1">
        <Link
          to={issuePath(item)}
          onClick={(event) => {
            event.preventDefault();
            onOpen();
          }}
          className="ui-focus line-clamp-2 break-words rounded text-sm text-zinc-900"
        >
          <bdi>{item.title}</bdi>
        </Link>
        {step && <p className="mt-0.5 break-words text-zinc-700">{item.reason}</p>}
        <div className="mt-0.5 flex h-5 items-center gap-x-3 overflow-hidden whitespace-nowrap text-xs text-zinc-600">
          <span className="tabular-nums">
            {withRepository && `${item.repo} `}#{item.number}
          </span>
          {item.priority === 'high' && <span className="font-medium text-zinc-900">High priority</span>}
          {item.idleDays === null ? (
            <time dateTime={since} title={`${step ? 'Waiting since' : 'Opened'} ${new Date(since).toLocaleString()}`}>
              {relativeAge(since, now)}
            </time>
          ) : (
            step?.type !== 'follow_up' && <span>{idleText(item.idleDays)}</span>
          )}
          {item.assignees.length > 0 && <AvatarStack people={item.assignees} size={20} max={3} />}
          {pulls.length > 0 && (
            <span className="inline-flex items-center gap-1" title={pulls.map((pull) => pull.title).join('\n')}>
              <GitPullRequest className="h-3.5 w-3.5" strokeWidth={1.4} aria-hidden />
              <span className="sr-only">Pull request </span>
              {pulls.map((pull) => `#${pull.number}`).join(', ')}
            </span>
          )}
          {item.commentCount > 0 && (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.4} aria-hidden />
              {item.commentCount}
              <span className="sr-only"> comments</span>
            </span>
          )}
          {item.milestone && <span className="truncate">{item.milestone.title}</span>}
          {item.labels.length > 0 && (
            <span className="hidden min-w-0 truncate text-zinc-600 group-hover/row:inline group-focus-visible/row:inline">
              {item.labels.map((label) => label.name).join(' · ')}
            </span>
          )}
        </div>
        {result && (
          <div className="mt-1">
            <ResultMessage result={{ ...result, snapshotAt: null }} onDismiss={onDismiss} />
          </div>
        )}
      </div>

      <div className="shrink-0 self-center">
        {pending ? (
          <Pending type={pending} />
        ) : (
          step &&
          !settled && (
            <StepButtons item={item} now={now} onReply={onReply} className="ui-button-secondary whitespace-nowrap !px-4 !py-1.5" />
          )
        )}
      </div>
    </li>
  );
};
