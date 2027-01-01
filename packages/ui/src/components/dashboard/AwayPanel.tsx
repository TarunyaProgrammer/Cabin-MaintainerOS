import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import type { AppNotification } from '@cabin/shared';
import { useOpenNotification } from '../../hooks';
import { formatSince, groupActivity, pageOf, type ActivityGroup } from '../../lib/activity';
import { openOnGitHub } from '../../lib/github';
import { relativeAge } from '../../lib/inbox';
import { repoId } from '../../lib/repos';
import { useWorkspaceStore } from '../../workspace-store';

const MAX_LINES = 3;
const textButton = 'ui-focus rounded text-zinc-700 underline underline-offset-4 hover:text-zinc-900';

const Line: React.FC<{ item: AppNotification; now: number; showRepository: boolean }> = ({ item, now, showRepository }) => {
  const open = useOpenNotification();
  const { ref, title, excerpt, createdAt, foundAt } = item;
  // Only what the activity check found has the number in its title
  const where = [showRepository && ref.repo, !foundAt && `#${ref.number}`].filter(Boolean).join(' ');
  const page = pageOf(item);
  return (
    <li className="flex items-start gap-1">
      <button
        type="button"
        onClick={() => open(item)}
        className="ui-focus min-w-0 flex-1 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-zinc-100"
      >
        <span className="flex flex-col sm:flex-row sm:items-baseline sm:gap-3">
          <span className="line-clamp-2 min-w-0 flex-1 break-words text-zinc-900 sm:line-clamp-1" title={title}>
            <bdi>{title}</bdi>
          </span>
          <span className="shrink-0 text-xs text-zinc-600">
            {where && `${where}, `}
            {relativeAge(createdAt, now)}
          </span>
        </span>
        {excerpt && (
          <span className="block truncate text-zinc-600">
            <bdi>{excerpt}</bdi>
          </span>
        )}
      </button>
      {page && (
        <button
          type="button"
          onClick={() => openOnGitHub(repoId(ref), page)}
          aria-label={`Open on GitHub: ${title}`}
          title="Open on GitHub"
          className="ui-icon-button mt-0.5 shrink-0"
        >
          <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.4} aria-hidden />
        </button>
      )}
    </li>
  );
};

const Group: React.FC<{ group: ActivityGroup; now: number }> = ({ group: { repository, items }, now }) => {
  const [expanded, setExpanded] = useState(false);
  const name = repository ?? 'Needs your reply';
  const hidden = items.length - MAX_LINES;
  return (
    <section aria-label={name} className={`min-w-0 ${repository ? '' : 'md:col-span-2'}`}>
      <h3 className="truncate px-2 pb-1 text-xs font-normal text-zinc-600">
        {name} ({items.length})
      </h3>
      <ul>
        {(expanded ? items : items.slice(0, MAX_LINES)).map((item) => (
          <Line key={item.id} item={item} now={now} showRepository={!repository} />
        ))}
      </ul>
      {hidden > 0 && (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className={`${textButton} ml-2 mt-1 text-xs`}>
          {expanded ? 'Show less' : `Show ${hidden} more`}
        </button>
      )}
    </section>
  );
};

/** What other people did since Cabin was last used. One quiet line when there is nothing new. */
export const AwayPanel: React.FC<{ now: number }> = ({ now }) => {
  const activity = useWorkspaceStore((state) => state.activity);
  const notifications = useWorkspaceStore((state) => state.notifications);
  const markRead = useWorkspaceStore((state) => state.markRead);
  const refreshActivity = useWorkspaceStore((state) => state.refreshActivity);
  const awaySince = activity?.awaySince;
  const groups = useMemo(() => (awaySince ? groupActivity(notifications, awaySince) : []), [notifications, awaySince]);
  if (!activity) return null;

  const { checkedAt, checking, error, warnings } = activity;
  const chooseLink = (
    <Link to="/automation?tab=repositories" className={`${textButton} text-xs`}>
      Choose repositories
    </Link>
  );
  const since = formatSince(activity.awaySince, now);
  const problem = error ? (
    <p role="alert" className="text-zinc-700">
      New activity could not be checked: {error}{' '}
      <button type="button" disabled={checking} onClick={() => void refreshActivity()} className={textButton}>
        {checking ? 'Checking…' : 'Try again'}
      </button>
    </p>
  ) : warnings.length > 0 ? (
    <details className="text-zinc-700">
      <summary className="ui-focus w-fit cursor-pointer rounded">Some activity may be missing</summary>
      <ul className="mt-1 space-y-1 break-words text-xs text-zinc-600">
        {warnings.map(({ repository, message }, index) => (
          <li key={index}>{repository ? `${repository}: ${message}` : message}</li>
        ))}
      </ul>
    </details>
  ) : null;

  if (groups.length === 0) {
    return (
      <div className="shrink-0 space-y-1 px-2 pb-3 text-zinc-600">
        {!error && (
          <p role="status">
            {checkedAt ? `Nothing new since ${since}. ` : 'Checking what happened in your repositories…'}
            {checkedAt && chooseLink}
          </p>
        )}
        {problem}
      </div>
    );
  }

  return (
    <section aria-labelledby="away-title" className="ui-panel mb-[22px] shrink-0 space-y-4 p-6">
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2 px-2">
        <div className="mr-auto">
          <h2 id="away-title" className="ui-section-title">
            While you were away
          </h2>
          <p className="text-xs text-zinc-600">
            Since {since}
            {!checkedAt && !error && ', still checking…'}
          </p>
        </div>
        {chooseLink}
        <button
          type="button"
          onClick={() => void markRead(groups.flatMap(({ items }) => items.map(({ id }) => id)))}
          className={`${textButton} text-xs`}
        >
          Mark all read
        </button>
      </div>
      {problem && <div className="px-2">{problem}</div>}
      <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
        {groups.map((group) => (
          <Group key={group.repository ?? ''} group={group} now={now} />
        ))}
      </div>
    </section>
  );
};
