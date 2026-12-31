import React, { useEffect, useMemo } from 'react';
import { ArrowUpRight, MoreHorizontal, GitPullRequest, Pencil, X } from 'lucide-react';
import type { IssueChange, IssueComment, IssueItem, ItemRef } from '@cabin/shared';
import { useOpenItem } from '../../hooks';
import { useIssuesStore } from '../../issues-store';
import { openOnGitHub } from '../../lib/github';
import { itemKey, relativeAge, repositoryName } from '../../lib/inbox';
import { followUpDraft, nextStep } from '../../lib/issues';
import { ResultMessage } from '../inbox/ResultMessage';
import { Markdown } from '../Markdown';
import { Avatar } from '../ui/Avatar';
import { Popover } from '../ui/Popover';
import { assignIssue } from './actions';
import { CLOSE_REASONS } from './BulkBar';
import { EditIssue } from './EditIssue';
import { Pending, idleText } from './IssueRow';
import { AssigneePicker, LabelPicker, MilestonePicker, formatDue, type ChangePickerProps } from './pickers';
import { ReplyBox } from './ReplyBox';
import { ClaimLoad } from './StepButton';

const FOLLOW_DELAY = 150;

/** One property: its value, and a pencil that appears when the row is pointed at or focused. */
const Property: React.FC<{
  name: string;
  item: IssueItem;
  Picker: React.FC<ChangePickerProps>;
  disabled: boolean;
  onChanges: (changes: IssueChange[]) => void;
  children: React.ReactNode;
}> = ({ name, item, Picker, disabled, onChanges, children }) => (
  <div className="group/property flex min-h-8 items-start gap-3">
    <dt className="w-20 shrink-0 pt-1.5 text-zinc-600">{name}</dt>
    <dd className="min-w-0 flex-1 pt-1.5 text-zinc-900">{children}</dd>
    <Popover
      label={name}
      kind="dialog"
      width={260}
      trigger={(props) => (
        <button
          type="button"
          {...props}
          disabled={disabled}
          aria-label={`Change ${name.toLowerCase()}`}
          title={`Change ${name.toLowerCase()}`}
          className="ui-icon-button opacity-0 transition-opacity focus-visible:opacity-100 group-hover/property:opacity-100 aria-expanded:opacity-100"
        >
          <Pencil className="h-3.5 w-3.5" strokeWidth={1.4} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <Picker
          items={[item]}
          onChanges={(changes) => {
            close();
            onChanges(changes);
          }}
        />
      )}
    </Popover>
  </div>
);

const Comment: React.FC<{ comment: IssueComment; now: number }> = ({ comment, now }) => (
  <li className="flex gap-3">
    <Avatar login={comment.author.login} url={comment.author.avatarUrl} size={28} />
    <div className="min-w-0 flex-1">
      <p className="mb-1 text-xs text-zinc-600">
        <span className="text-[13px] text-zinc-900">{comment.author.login}</span>
        {comment.isMaintainer && ', maintainer'}, {relativeAge(comment.createdAt, now)}
      </p>
      <Markdown>{comment.body}</Markdown>
    </div>
  </li>
);

interface IssuePanelProps {
  issue: ItemRef;
  now: number;
  headingRef: React.Ref<HTMLHeadingElement>;
  onClose: () => void;
  onLeaveReply: () => void;
}

export const IssuePanel: React.FC<IssuePanelProps> = ({ issue, now, headingRef, onClose, onLeaveReply }) => {
  const key = itemKey(issue);
  const openItem = useOpenItem();
  const listed = useIssuesStore((state) => state.snapshot?.items.find((other) => itemKey(other) === key));
  const loaded = useIssuesStore((state) => state.details[key]);
  const pending = useIssuesStore((state) => state.pending[key]);
  const result = useIssuesStore((state) => state.results[key]);
  const edit = useIssuesStore((state) => state.edits[key]);
  const { loadDetail, apply, ask, dismissResults, setEdit, setReply, requestReply } = useIssuesStore.getState();

  const detail = loaded?.data ?? null;
  const listedAt = listed?.updatedAt;
  useEffect(() => {
    // Moving fast through the list should not ask GitHub for every issue on the way.
    const timer = setTimeout(() => void loadDetail(issue), FOLLOW_DELAY);
    return () => clearTimeout(timer);
  }, [key, listedAt]);

  const item = useMemo(() => {
    if (!detail) return listed ?? null;
    if (!listed) return detail.item;
    return Date.parse(detail.item.updatedAt) > Date.parse(listed.updatedAt) ? detail.item : listed;
  }, [listed, detail]);

  const closed = detail?.state === 'closed';
  const name = `${repositoryName(issue)} #${issue.number}`;

  const header = (
    <div className="flex shrink-0 items-center gap-1 pb-1 pl-5 pr-3 pt-3">
      <button
        type="button"
        onClick={() => openOnGitHub(repositoryName(issue), `/issues/${issue.number}`)}
        title="Open on GitHub"
        className="ui-focus mr-auto inline-flex min-w-0 items-center gap-1 rounded text-xs text-zinc-600 hover:text-zinc-900"
      >
        <span className="truncate">
          {issue.repo} #{issue.number}
        </span>
        <ArrowUpRight className="h-3 w-3 shrink-0" strokeWidth={1.5} aria-hidden />
      </button>
      {item && detail && (
        <Popover
          label={`Actions for ${name}`}
          trigger={(props) => (
            <button type="button" {...props} aria-label="More actions" title="More actions" className="ui-icon-button">
              <MoreHorizontal className="h-4 w-4" strokeWidth={1.4} aria-hidden />
            </button>
          )}
        >
          {(close) => (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  close();
                  if (edit) return;
                  const base = { title: detail.item.title, body: detail.body, updatedAt: detail.item.updatedAt };
                  setEdit(key, { title: base.title, body: base.body, base, conflict: false });
                }}
                className="ui-menu-item"
              >
                Edit title and text
              </button>
              {!closed &&
                CLOSE_REASONS.map(({ reason, text }) => (
                  <button
                    key={reason}
                    type="button"
                    role="menuitem"
                    disabled={Boolean(pending)}
                    onClick={() => {
                      close();
                      void apply([item], [{ type: 'close', reason }]);
                    }}
                    className="ui-menu-item"
                  >
                    {text}
                  </button>
                ))}
            </>
          )}
        </Popover>
      )}
      <button type="button" onClick={onClose} aria-label="Close the panel" title="Close (Esc)" className="ui-icon-button">
        <X className="h-4 w-4" strokeWidth={1.4} aria-hidden />
      </button>
    </div>
  );

  if (!item) {
    return (
      <>
        {header}
        <h2 ref={headingRef} tabIndex={-1} className="px-5 text-lg text-zinc-900 outline-none">
          Issue #{issue.number}
        </h2>
        {loaded?.error ? (
          <div role="alert" className="space-y-3 px-5 py-3">
            <p className="break-words text-rose-700">{loaded.error}</p>
            <button type="button" onClick={() => void loadDetail(issue)} className="ui-button-secondary !px-4 !py-1.5">
              Try again
            </button>
          </div>
        ) : (
          <p role="status" className="px-5 py-3 text-zinc-600">
            Loading…
          </p>
        )}
      </>
    );
  }

  const step = closed ? null : nextStep(item);
  const question =
    step?.type === 'reply' ? [...(detail?.comments ?? [])].reverse().find((comment) => !comment.isMaintainer) : undefined;
  const change = (changes: IssueChange[]) => {
    const [first] = changes;
    if (first?.type === 'assign') assignIssue(item, first.login);
    else if (first?.type === 'unassign') ask({ items: [item], changes });
    else void apply([item], changes);
  };
  const blocked = Boolean(pending) || closed;

  return (
    <>
      {header}
      <div key={key} className="min-h-0 flex-1 select-text space-y-5 overflow-y-auto px-5 pb-6">
        {edit ? (
          <>
            <h2 ref={headingRef} tabIndex={-1} className="sr-only">
              Edit #{item.number}
            </h2>
            <EditIssue item={item} edit={edit} />
          </>
        ) : (
          <header className="space-y-2">
            <h2 ref={headingRef} tabIndex={-1} className="break-words text-[21px] leading-[1.25] tracking-[-0.015em] text-zinc-900 outline-none">
              <bdi>{item.title}</bdi>
            </h2>
            <p className="break-words text-zinc-700">{closed ? 'This issue is closed.' : item.reason}</p>
          </header>
        )}

        {!closed && item.assignees.length === 0 && item.requests.length > 0 && (
          <ul className="space-y-4">
            {item.requests.map((request, i) => (
              <li key={`${request.login}-${request.requestedAt}`} className="flex items-start gap-3">
                <Avatar login={request.login} size={28} />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-zinc-600">
                    <span className="text-[13px] text-zinc-900">{request.login}</span>, {relativeAge(request.requestedAt, now)},{' '}
                    <ClaimLoad login={request.login} item={item} />
                  </p>
                  <p className="line-clamp-3 break-words text-zinc-700">{request.excerpt}</p>
                </div>
                <button
                  type="button"
                  disabled={blocked}
                  onClick={() => assignIssue(item, request.login)}
                  aria-label={`Assign @${request.login}`}
                  className={`${i === 0 && step?.type === 'assign' ? 'ui-button-primary' : 'ui-button-secondary'} !px-4 !py-1.5`}
                >
                  Assign
                </button>
              </li>
            ))}
          </ul>
        )}

        {question && (
          <div className="flex items-start gap-3">
            <Avatar login={question.author.login} url={question.author.avatarUrl} size={28} />
            <div className="min-w-0 flex-1">
              <p className="text-xs text-zinc-600">
                <span className="text-[13px] text-zinc-900">{question.author.login}</span>, {relativeAge(question.createdAt, now)}
              </p>
              <p className="line-clamp-4 break-words text-zinc-700">{question.body}</p>
            </div>
            <button type="button" onClick={() => requestReply(key)} className="ui-button-primary !px-4 !py-1.5">
              Reply
            </button>
          </div>
        )}

        {step?.type === 'follow_up' && (
          <div className="flex flex-wrap gap-2">
            {!step.own && (
              <button
                type="button"
                onClick={() => {
                  if (!useIssuesStore.getState().replies[key]) setReply(key, followUpDraft(step.logins));
                  requestReply(key);
                }}
                className="ui-button-primary !px-4 !py-1.5"
              >
                Ask how it is going
              </button>
            )}
            {step.logins.map((login) => (
              <button
                key={login}
                type="button"
                disabled={blocked}
                onClick={() => ask({ items: [item], changes: [{ type: 'unassign', login }] })}
                className="ui-button-secondary max-w-full truncate !px-4 !py-1.5"
              >
                Unassign @{login}
              </button>
            ))}
          </div>
        )}

        {closed && (
          <button type="button" disabled={Boolean(pending)} onClick={() => void apply([item], [{ type: 'reopen' }])} className="ui-button-secondary !px-4 !py-1.5">
            Reopen
          </button>
        )}

        {pending && pending !== 'comment' && pending !== 'edit' && (
          <p role="status">
            <Pending type={pending} />
          </p>
        )}
        {result && !pending && <ResultMessage result={{ ...result, snapshotAt: null }} onDismiss={() => dismissResults([key])} />}

        <dl>
          <Property name="Assignee" item={item} Picker={AssigneePicker} disabled={blocked} onChanges={change}>
            {item.assignees.length === 0 ? (
              <span className="text-zinc-600">Nobody</span>
            ) : (
              item.assignees.map((person) => (
                <span key={person.login} className="mb-1 mr-3 inline-flex max-w-full items-center gap-2 align-middle">
                  <Avatar login={person.login} url={person.avatarUrl} size={20} />
                  <span className="truncate">{person.login}</span>
                </span>
              ))
            )}
            {item.assignees.length > 0 && item.idleDays !== null && step?.type !== 'follow_up' && <span className="text-zinc-600">{idleText(item.idleDays)}</span>}
          </Property>
          <Property name="Labels" item={item} Picker={LabelPicker} disabled={blocked} onChanges={change}>
            {item.labels.length === 0 ? (
              <span className="text-zinc-600">None</span>
            ) : (
              <span className="break-words">{item.labels.map((label) => label.name).join(', ')}</span>
            )}
          </Property>
          <Property name="Milestone" item={item} Picker={MilestonePicker} disabled={blocked} onChanges={change}>
            {item.milestone ? (
              <>
                <span className="break-words">{item.milestone.title}</span>
                {item.milestone.dueOn && <span className="text-zinc-600">, due {formatDue(item.milestone.dueOn)}</span>}
              </>
            ) : (
              <span className="text-zinc-600">None</span>
            )}
          </Property>
          {item.linkedPullRequests.length > 0 && (
            <div className="flex items-start gap-3">
              <dt className="w-20 shrink-0 pt-1.5 text-zinc-600">Solved by</dt>
              <dd className="min-w-0 flex-1">
                {item.linkedPullRequests.map((pull) => (
                  <button
                    key={pull.number}
                    type="button"
                    onClick={() => openItem({ owner: item.owner, repo: item.repo, number: pull.number })}
                    className="ui-focus flex max-w-full items-center gap-2 rounded py-1.5 text-left text-zinc-900 underline-offset-4 hover:underline"
                  >
                    <GitPullRequest className="h-4 w-4 shrink-0" strokeWidth={1.4} aria-hidden />
                    <span className="truncate">
                      #{pull.number} {pull.title}
                    </span>
                    {pull.isDraft && <span className="shrink-0 text-xs text-zinc-600">draft</span>}
                  </button>
                ))}
              </dd>
            </div>
          )}
        </dl>

        {!detail &&
          (loaded?.error ? (
            <div role="alert" className="space-y-3">
              <p className="break-words text-rose-700">The text and comments could not be loaded. {loaded.error}</p>
              <button type="button" onClick={() => void loadDetail(issue)} className="ui-button-secondary !px-4 !py-1.5">
                Try again
              </button>
            </div>
          ) : (
            <div role="status" className="space-y-3 border-t border-line pt-5">
              <span className="sr-only">Loading the text and comments…</span>
              {[90, 75, 82, 40].map((width) => (
                <div key={width} className="ui-skeleton h-3" style={{ width: `${width}%` }} aria-hidden />
              ))}
            </div>
          ))}
        {detail && !edit && (
          <section aria-label="Description" className="border-t border-line pt-4">
            <p className="mb-2 text-xs text-zinc-600">
              <span className="text-[13px] text-zinc-900">{item.author.login}</span> opened this {relativeAge(item.createdAt, now)}
            </p>
            {detail.body.trim() ? <Markdown>{detail.body}</Markdown> : <p className="text-zinc-600">No description.</p>}
          </section>
        )}
        {detail && detail.comments.length > 0 && (
          <section aria-label="Comments" className="space-y-5 border-t border-line pt-5">
            {detail.commentsTruncated && (
              <button
                type="button"
                onClick={() => openOnGitHub(repositoryName(issue), `/issues/${issue.number}`)}
                className="ui-focus rounded text-zinc-700 underline underline-offset-4"
              >
                Older comments on GitHub
              </button>
            )}
            <ul className="space-y-5">
              {detail.comments.map((comment) => (
                <Comment key={comment.id} comment={comment} now={now} />
              ))}
            </ul>
          </section>
        )}
        {detail && loaded?.error && (
          <p role="alert" className="break-words text-amber-700">
            This may be out of date. {loaded.error}
          </p>
        )}
      </div>
      <ReplyBox key={`reply-${key}`} item={item} onLeave={onLeaveReply} />
    </>
  );
};
