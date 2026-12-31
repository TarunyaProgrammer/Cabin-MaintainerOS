import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import type { NextAction } from '@cabin/shared';
import { useInboxItems, useOpenItem, useUpNext } from '../../hooks';
import { useInboxStore } from '../../inbox-store';
import { useIssuesStore } from '../../issues-store';
import { itemKey, relativeAge, repositoryName } from '../../lib/inbox';
import { nextStep, waitingSince, type IssueNextStep, type UpNextEntry } from '../../lib/issues';
import { SnoozeMenu } from '../inbox/SnoozeMenu';
import { Avatar } from '../ui/Avatar';
import { RingForm } from './shapes';

const PULL_TEXT: Partial<Record<NextAction, string>> = {
  approve_ci: 'Approve CI…',
  review: 'Review',
  merge: 'Merge…',
};
const ISSUE_TEXT: Record<IssueNextStep['type'], string> = { assign: 'Assign…', reply: 'Reply', follow_up: 'Follow up' };

const onInkButton =
  'ui-focus-ink inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 text-[13px] leading-5 transition-colors';

const MAX_QUEUED = 9;

interface EntryView {
  action: string;
  reason: string;
  person: { login: string; avatarUrl?: string };
  since: string;
  size?: string;
}

const describe = (entry: UpNextEntry): EntryView => {
  if (entry.kind === 'pull') {
    const { item } = entry;
    return {
      action: PULL_TEXT[item.nextAction] ?? 'Open',
      reason: item.nextActionReason,
      person: { login: item.author, avatarUrl: item.authorAvatarUrl },
      since: item.createdAt,
      size: `${item.changedFileCount} ${item.changedFileCount === 1 ? 'file' : 'files'}, +${item.additions.toLocaleString()} -${item.deletions.toLocaleString()}`,
    };
  }
  const { item } = entry;
  const step = nextStep(item);
  const [assignee] = item.assignees;
  return {
    action: step ? ISSUE_TEXT[step.type] : 'Open',
    reason: item.reason,
    person: step?.type === 'assign' ? { login: step.logins[0] } : step?.type === 'follow_up' && assignee ? assignee : item.author,
    since: new Date(waitingSince(item)).toISOString(),
  };
};

const useOpenEntry = () => {
  const openItem = useOpenItem();
  return (entry: UpNextEntry, startAction = false) => {
    if (startAction && entry.kind === 'issue' && nextStep(entry.item)?.type === 'reply') {
      useIssuesStore.getState().requestReply(itemKey(entry.item));
    }
    openItem(entry.item, startAction);
  };
};

const NextItem: React.FC<{ entry: UpNextEntry; now: number }> = ({ entry, now }) => {
  const openEntry = useOpenEntry();
  const { item } = entry;
  const { action, reason, person, since, size } = describe(entry);
  return (
    <div className="relative">
      <div className="flex items-center gap-2.5 text-onInkMuted" title={size}>
        <Avatar login={person.login} url={person.avatarUrl} size={28} />
        <span className="min-w-0 truncate">
          <span className="text-onInk">{person.login}</span>, {relativeAge(since, now)}
        </span>
      </div>
      <p className="mt-3 line-clamp-3 break-words text-[21px] leading-[1.25] tracking-[-0.015em]">
        <bdi>{item.title}</bdi>
      </p>
      <p className="mt-2 line-clamp-2 break-words text-onInkMuted">{reason}</p>
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={() => openEntry(entry, true)}
          aria-label={`${action} ${repositoryName(item)} #${item.number}`}
          className={`${onInkButton} flex-1 bg-onInk text-ink hover:bg-onInk/85`}
        >
          {action}
          <ArrowRight className="h-4 w-4" strokeWidth={1.4} aria-hidden />
        </button>
        {entry.kind === 'pull' && (
          <SnoozeMenu item={entry.item} className={`${onInkButton} border border-onInk/60 hover:bg-onInk/10`}>
            Later
          </SnoozeMenu>
        )}
      </div>
    </div>
  );
};

/** What follows, one line each. The list gives way first when the panel is short. */
const Queue: React.FC<{ entries: UpNextEntry[]; pulls: number; issues: number }> = ({ entries, pulls, issues }) => {
  const openEntry = useOpenEntry();
  return (
    <div className="relative mt-5 flex min-h-0 flex-1 flex-col border-t border-onInk/20 pt-3">
      <h3 className="pb-1 text-xs font-normal text-onInkMuted">Then</h3>
      <ul className="-mx-2 min-h-0 overflow-y-auto">
        {entries.map((entry) => {
          const { action, reason } = describe(entry);
          return (
            <li key={itemKey(entry.item)}>
              <button
                type="button"
                onClick={() => openEntry(entry)}
                title={`${repositoryName(entry.item)} #${entry.item.number}\n${reason}`}
                className="ui-focus-ink flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-onInk/10"
              >
                <span className="min-w-0 flex-1 truncate">
                  <bdi>{entry.item.title}</bdi>
                </span>
                <span className="shrink-0 text-xs text-onInkMuted">{action.replace('…', '')}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex shrink-0 gap-5">
        {pulls > 0 && (
          <Link to="/inbox" className="ui-focus-ink rounded underline-offset-4 hover:underline">
            Open inbox ({pulls})
          </Link>
        )}
        {issues > 0 && (
          <Link to="/issues" className="ui-focus-ink rounded underline-offset-4 hover:underline">
            Open issues ({issues})
          </Link>
        )}
      </div>
    </div>
  );
};

export const UpNextPanel: React.FC<{ now: number }> = ({ now }) => {
  const { snoozed } = useInboxItems();
  const entries = useUpNext();
  const loaded = useInboxStore((state) => Boolean(state.snapshot?.fetchedAt));
  const [entry, ...rest] = entries;
  const pulls = entries.filter((other) => other.kind === 'pull').length;

  return (
    <section style={{ gridArea: 'next' }} aria-labelledby="next-title" className="ui-panel-ink relative flex min-h-0 flex-col overflow-hidden p-6">
      <RingForm className="pointer-events-none absolute -right-16 -top-24 w-[300px] opacity-50" />
      <h2 id="next-title" className="relative mb-5 text-[17px] font-normal tracking-[-0.01em]">
        Up next
      </h2>
      {entry ? (
        <>
          <NextItem key={itemKey(entry.item)} entry={entry} now={now} />
          {rest.length > 0 && <Queue entries={rest.slice(0, MAX_QUEUED)} pulls={pulls} issues={entries.length - pulls} />}
        </>
      ) : (
        <div className="relative mt-auto space-y-2">
          {loaded && <Check className="h-6 w-6" strokeWidth={1.25} aria-hidden />}
          <p className="text-[21px]">{loaded ? 'Nothing needs you' : 'Loading your inbox…'}</p>
          {loaded && (
            <p className="text-onInkMuted">
              {snoozed.length > 0
                ? `${snoozed.length} snoozed ${snoozed.length === 1 ? 'item comes' : 'items come'} back later.`
                : 'Pull requests and issues that wait for you show up here.'}
            </p>
          )}
        </div>
      )}
    </section>
  );
};
