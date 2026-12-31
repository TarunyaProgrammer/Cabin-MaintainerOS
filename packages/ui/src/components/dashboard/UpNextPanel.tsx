import React from 'react';
import { ArrowRight, Check, ListTodo } from 'lucide-react';
import type { InboxItem, NextAction } from '@cabin/shared';
import { useInboxItems, useOpenItem } from '../../hooks';
import { useInboxStore } from '../../inbox-store';
import { relativeAge, repositoryName } from '../../lib/inbox';
import { pickUpNext } from '../../lib/snooze';
import { SnoozeMenu } from '../inbox/SnoozeMenu';
import { Avatar } from '../ui/Avatar';
import { RingForm } from './shapes';

const ACTION_TEXT: Partial<Record<NextAction, string>> = {
  approve_ci: 'Approve CI…',
  review: 'Review',
  merge: 'Merge…',
};

const onInkButton =
  'ui-focus-ink inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 text-[13px] leading-5 transition-colors';

const NextItem: React.FC<{ item: InboxItem; now: number }> = ({ item, now }) => {
  const openItem = useOpenItem();
  return (
    <>
      <div className="relative mt-auto min-h-0 space-y-2">
        <p className="line-clamp-2 break-words text-[17px] leading-snug">
          <bdi>{item.title}</bdi>
        </p>
        <p className="line-clamp-2 break-words text-onInkMuted">{item.nextActionReason}</p>
        <p className="truncate text-xs text-onInkMuted">
          {repositoryName(item).split('/')[1]} #{item.number}, {item.changedFileCount}{' '}
          {item.changedFileCount === 1 ? 'file' : 'files'}, +{item.additions.toLocaleString()} -{item.deletions.toLocaleString()}
        </p>
      </div>
      <div className="relative mt-3 flex items-center gap-2.5 border-t border-onInk/25 pt-3">
        <Avatar login={item.author} url={item.authorAvatarUrl} size={32} />
        <span className="min-w-0 leading-tight">
          <span className="block truncate">{item.author}</span>
          <span className="block text-xs text-onInkMuted">{relativeAge(item.createdAt, now)}</span>
        </span>
      </div>
      <div className="relative mt-3 flex gap-2">
        <button
          type="button"
          onClick={() => openItem(item, true)}
          aria-label={`${ACTION_TEXT[item.nextAction] ?? 'Open'} ${repositoryName(item)} #${item.number}`}
          className={`${onInkButton} flex-1 bg-onInk text-ink hover:bg-onInk/85`}
        >
          {ACTION_TEXT[item.nextAction] ?? 'Open'}
          <ArrowRight className="h-4 w-4" strokeWidth={1.4} aria-hidden />
        </button>
        <SnoozeMenu item={item} className={`${onInkButton} border border-onInk/60 hover:bg-onInk/10`}>
          Later
        </SnoozeMenu>
      </div>
    </>
  );
};

export const UpNextPanel: React.FC<{ now: number }> = ({ now }) => {
  const { needsYou, snoozed } = useInboxItems();
  const loaded = useInboxStore((state) => Boolean(state.snapshot?.fetchedAt));
  const item = pickUpNext(needsYou);

  return (
    <section style={{ gridArea: 'next' }} aria-labelledby="next-title" className="ui-panel-ink relative flex min-h-0 flex-col overflow-hidden px-6 pb-5 pt-6">
      <RingForm className="pointer-events-none absolute left-1/2 top-0 w-[min(94%,300px)] -translate-x-1/2 opacity-80" />
      {/* Keeps the text on plain black whatever the drawing does behind it. */}
      <div className="absolute inset-x-0 bottom-0 h-3/4 bg-gradient-to-t from-ink from-40% via-ink/85 to-transparent" aria-hidden />
      <div className="relative flex items-center gap-2.5">
        <ListTodo className="h-[18px] w-[18px]" strokeWidth={1.35} aria-hidden />
        <h2 id="next-title" className="text-[17px] font-normal tracking-[-0.01em]">
          Up next
        </h2>
        {needsYou.length > 1 && <span className="ml-auto text-xs tabular-nums text-onInkMuted">1 of {needsYou.length}</span>}
      </div>
      {item ? (
        <NextItem key={`${item.repo}#${item.number}`} item={item} now={now} />
      ) : (
        <div className="relative mt-auto space-y-2">
          {loaded && <Check className="h-6 w-6" strokeWidth={1.25} aria-hidden />}
          <p className="text-[17px]">{loaded ? 'Nothing needs you' : 'Loading your inbox…'}</p>
          {loaded && (
            <p className="text-onInkMuted">
              {snoozed.length > 0
                ? `${snoozed.length} snoozed ${snoozed.length === 1 ? 'item comes' : 'items come'} back later.`
                : 'New pull requests that need a decision show up here.'}
            </p>
          )}
        </div>
      )}
    </section>
  );
};
