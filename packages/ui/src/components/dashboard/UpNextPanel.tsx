import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import type { InboxItem, NextAction } from '@cabin/shared';
import { useInboxItems, useOpenItem } from '../../hooks';
import { useInboxStore } from '../../inbox-store';
import { itemKey, relativeAge, repositoryName } from '../../lib/inbox';
import { orderByUrgency } from '../../lib/snooze';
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

const MAX_QUEUED = 9;

const NextItem: React.FC<{ item: InboxItem; now: number }> = ({ item, now }) => {
  const openItem = useOpenItem();
  const size = `${item.changedFileCount} ${item.changedFileCount === 1 ? 'file' : 'files'}, +${item.additions.toLocaleString()} -${item.deletions.toLocaleString()}`;
  return (
    <div className="relative">
      <div className="flex items-center gap-2.5 text-onInkMuted" title={size}>
        <Avatar login={item.author} url={item.authorAvatarUrl} size={28} />
        <span className="min-w-0 truncate">
          <span className="text-onInk">{item.author}</span>, {relativeAge(item.createdAt, now)}
        </span>
      </div>
      <p className="mt-3 line-clamp-3 break-words text-[21px] leading-[1.25] tracking-[-0.015em]">
        <bdi>{item.title}</bdi>
      </p>
      <p className="mt-2 line-clamp-2 break-words text-onInkMuted">{item.nextActionReason}</p>
      <div className="mt-4 flex gap-2">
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
    </div>
  );
};

/** What follows, one line each. The list gives way first when the panel is short. */
const Queue: React.FC<{ items: InboxItem[]; total: number }> = ({ items, total }) => {
  const openItem = useOpenItem();
  return (
    <div className="relative mt-5 flex min-h-0 flex-1 flex-col border-t border-onInk/20 pt-3">
      <h3 className="pb-1 text-xs font-normal text-onInkMuted">Then</h3>
      <ul className="-mx-2 min-h-0 overflow-y-auto">
        {items.map((item) => (
          <li key={itemKey(item)}>
            <button
              type="button"
              onClick={() => openItem(item)}
              title={`${repositoryName(item)} #${item.number}\n${item.nextActionReason}`}
              className="ui-focus-ink flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-onInk/10"
            >
              <span className="min-w-0 flex-1 truncate">
                <bdi>{item.title}</bdi>
              </span>
              <span className="shrink-0 text-xs text-onInkMuted">{(ACTION_TEXT[item.nextAction] ?? 'Open').replace('…', '')}</span>
            </button>
          </li>
        ))}
      </ul>
      <Link to="/inbox" className="ui-focus-ink mt-3 shrink-0 self-start rounded underline-offset-4 hover:underline">
        Open inbox ({total})
      </Link>
    </div>
  );
};

export const UpNextPanel: React.FC<{ now: number }> = ({ now }) => {
  const { needsYou, snoozed } = useInboxItems();
  const loaded = useInboxStore((state) => Boolean(state.snapshot?.fetchedAt));
  const [item, ...rest] = orderByUrgency(needsYou);

  return (
    <section style={{ gridArea: 'next' }} aria-labelledby="next-title" className="ui-panel-ink relative flex min-h-0 flex-col overflow-hidden p-6">
      <RingForm className="pointer-events-none absolute -right-16 -top-24 w-[300px] opacity-50" />
      <h2 id="next-title" className="relative mb-5 text-[17px] font-normal tracking-[-0.01em]">
        Up next
      </h2>
      {item ? (
        <>
          <NextItem key={itemKey(item)} item={item} now={now} />
          {rest.length > 0 && <Queue items={rest.slice(0, MAX_QUEUED)} total={needsYou.length} />}
        </>
      ) : (
        <div className="relative mt-auto space-y-2">
          {loaded && <Check className="h-6 w-6" strokeWidth={1.25} aria-hidden />}
          <p className="text-[21px]">{loaded ? 'Nothing needs you' : 'Loading your inbox…'}</p>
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
