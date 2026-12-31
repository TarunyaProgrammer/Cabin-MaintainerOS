import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Archive,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  GitPullRequest,
  KeyRound,
  Minus,
  RefreshCw,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { CheckStatus, PullRequest } from '@cabin/shared';
import { useNow } from '../hooks';
import { itemRef, pullRef } from '../lib/ai';
import { openOnGitHub } from '../lib/github';
import { itemKey, relativeAge } from '../lib/inbox';
import { groupByRepository, sortReviews, type SortBy } from '../lib/queue';
import { reviewPath } from '../lib/routes';
import { useCabinStore } from '../store';
import { ResolveLocallyDialog } from './ResolveLocallyDialog';
import { ReviewHint } from './review-jobs/ReviewHint';
import { SelectableAvatar } from './review-jobs/SelectableAvatar';
import { SelectionBar } from './review-jobs/SelectionBar';
import { toggleOnKey, useReviewSelection, type RowSelection } from './review-jobs/useReviewSelection';
import { EmptyState } from './ui/EmptyState';

const STATUS_ICONS: Record<CheckStatus, LucideIcon> = { passed: Check, failed: X, pending: CircleDashed, unknown: Minus };

const CI_TEXT: Record<CheckStatus, string> = {
  passed: 'CI passed',
  failed: 'CI failed',
  pending: 'CI running',
  unknown: 'No CI result',
};

const MERGE_TEXT: Record<CheckStatus, string> = {
  passed: 'No conflicts',
  failed: 'Conflicts',
  pending: 'Checking conflicts',
  unknown: 'Conflicts unknown',
};

const refOf = (review: PullRequest) => itemRef(pullRef(review));

const Status: React.FC<{ status: CheckStatus; text: string }> = ({ status, text }) => {
  const Icon = STATUS_ICONS[status];
  return (
    <span className={`inline-flex items-center gap-1 ${status === 'failed' ? 'text-rose-700' : ''}`}>
      <Icon className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
      {text}
    </span>
  );
};

interface QueueRowProps {
  review: PullRequest;
  now: number;
  selection: RowSelection;
  onResolve: () => void;
}

const QueueRow: React.FC<QueueRowProps> = ({ review, now, selection, onResolve }) => {
  const navigate = useNavigate();
  const name = `${review.repositoryId} #${review.prNumber}`;
  const ref = useMemo(() => refOf(review), [review]);
  const open = () => navigate(reviewPath(review.repoOwner, review.repoName, review.prNumber), { state: { from: '/queue' } });
  return (
    <li
      onKeyDown={(event) => toggleOnKey(event, selection)}
      className={`group/row flex items-center gap-4 px-5 py-3.5 first:rounded-t-panel last:rounded-b-panel hover:bg-surface ${
        selection.checked ? 'bg-surface' : ''
      }`}
    >
      <SelectableAvatar login={review.author} url={review.authorAvatarUrl} name={name} selection={selection} />
      <div className="min-w-0 flex-1 space-y-0.5">
        <button type="button" onClick={open} className="ui-focus line-clamp-2 break-words rounded text-left text-sm text-zinc-900 underline-offset-4 hover:underline">
          <bdi>{review.title}</bdi>
        </button>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-600">
          <span>{name}</span>
          <span>{review.author}</span>
          <time dateTime={review.requestedDate}>requested {relativeAge(review.requestedDate, now)}</time>
          <Status status={review.ciStatus} text={CI_TEXT[review.ciStatus]} />
          <Status status={review.mergeConflictStatus} text={MERGE_TEXT[review.mergeConflictStatus]} />
          <ReviewHint item={ref} />
          {review.labels.slice(0, 3).map((label) => (
            <span key={label} className="rounded-full border border-zinc-400 px-2 leading-[18px]">
              {label}
            </span>
          ))}
        </p>
      </div>
      <button type="button" onClick={onResolve} aria-label={`Resolve ${name} locally`} title="Resolve locally" className="ui-icon-button">
        <Archive className="h-4 w-4" strokeWidth={1.4} aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => openOnGitHub(`${review.repoOwner}/${review.repoName}`, `/pull/${review.prNumber}`)}
        aria-label={`Open ${name} on GitHub`}
        title="Open on GitHub"
        className="ui-icon-button"
      >
        <ArrowUpRight className="h-4 w-4" strokeWidth={1.4} aria-hidden />
      </button>
      <button type="button" onClick={open} aria-label={`Review ${name}`} className="ui-button-primary !px-4 !py-1.5">
        Review
      </button>
    </li>
  );
};

export const ReviewQueue: React.FC = () => {
  const navigate = useNavigate();
  const now = useNow();
  const { reviews, loadingReviews, fetchReviews, settings } = useCabinStore();
  const [grouped, setGrouped] = useState(true);
  const [sortBy, setSortBy] = useState<SortBy>('newest');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [resolving, setResolving] = useState<PullRequest | null>(null);

  useEffect(() => {
    if (settings.hasGithubToken) void fetchReviews();
  }, [settings.hasGithubToken]);

  const pending = useMemo(
    () => sortReviews(reviews.filter((review) => review.reviewStatus === 'pending'), sortBy),
    [reviews, sortBy]
  );

  const rows = useMemo(() => {
    const visible = grouped
      ? groupByRepository(pending).flatMap(([id, items]) => (collapsed.has(id) ? [] : items))
      : pending;
    return visible.map((review) => ({
      key: itemKey(refOf(review)),
      request: { ref: refOf(review), title: review.title, author: review.author },
    }));
  }, [pending, grouped, collapsed]);
  const selection = useReviewSelection(rows);

  if (!settings.hasGithubToken) {
    return (
      <EmptyState
        icon={KeyRound}
        title="Connect GitHub to fill the queue"
        detail="Add a GitHub token in Settings. Cabin then lists the pull requests other people asked you to review."
      >
        <button type="button" onClick={() => navigate('/settings')} className="ui-button-primary">
          Open Settings
        </button>
      </EmptyState>
    );
  }

  const toggleGroup = (id: string) => {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    setCollapsed(next);
  };

  const list = (items: PullRequest[]) => (
    <ul className="ui-panel divide-y divide-zinc-200">
      {items.map((review) => (
        <QueueRow
          key={review.id}
          review={review}
          now={now}
          selection={selection.forRow(itemKey(refOf(review)))}
          onResolve={() => setResolving(review)}
        />
      ))}
    </ul>
  );

  const content = () => {
    if (pending.length === 0 && loadingReviews) {
      return (
        <div role="status" className="ui-panel space-y-5 p-6">
          <span className="sr-only">Loading review requests…</span>
          {[60, 42, 52].map((width) => (
            <div key={width} className="ui-skeleton h-4" style={{ width: `${width}%` }} aria-hidden />
          ))}
        </div>
      );
    }
    if (pending.length === 0) {
      return (
        <EmptyState
          icon={GitPullRequest}
          title="No review requests"
          detail="Pull requests on any repository where someone requests your review are listed here. Those on your own repositories are in the inbox."
        />
      );
    }
    if (!grouped) return list(pending);
    return groupByRepository(pending).map(([id, items]) => {
      const isOpen = !collapsed.has(id);
      const Chevron = isOpen ? ChevronDown : ChevronRight;
      return (
        <section key={id}>
          <h2 className="mb-2">
            <button type="button" aria-expanded={isOpen} onClick={() => toggleGroup(id)} className="ui-focus ui-section-title flex items-center gap-2 rounded-lg">
              <Chevron className="h-4 w-4" strokeWidth={1.4} aria-hidden />
              {id}
              <span className="text-[13px] tabular-nums text-zinc-600">{items.length}</span>
            </button>
          </h2>
          {isOpen && list(items)}
        </section>
      );
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Grouping" className="ui-segmented">
          <button type="button" aria-pressed={grouped} onClick={() => setGrouped(true)}>
            By repository
          </button>
          <button type="button" aria-pressed={!grouped} onClick={() => setGrouped(false)}>
            One list
          </button>
        </div>
        <select value={sortBy} onChange={(event) => setSortBy(event.target.value as SortBy)} aria-label="Sort" className="ui-input !rounded-full !py-2">
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="alpha">By title</option>
        </select>
        <button
          type="button"
          disabled={loadingReviews}
          onClick={() => void fetchReviews(true)}
          className="ui-button-secondary ml-auto inline-flex items-center gap-2 !px-4 !py-1.5"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingReviews ? 'animate-spin' : ''}`} strokeWidth={1.5} aria-hidden />
          Refresh
        </button>
      </div>
      {content()}
      <SelectionBar requests={selection.requests} onClear={selection.clear} />
      {resolving && <ResolveLocallyDialog review={resolving} onClose={() => setResolving(null)} />}
    </div>
  );
};
