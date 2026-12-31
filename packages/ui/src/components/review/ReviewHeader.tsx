import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, MoreHorizontal } from 'lucide-react';
import type { ApprovalDecision, PullRequest, ReviewSession } from '@cabin/shared';
import { sessionDecision } from '../../lib/decisions';
import { relativeAge } from '../../lib/inbox';
import type { RoundEntry } from '../../lib/review-jobs';
import { Avatar } from '../ui/Avatar';
import { Popover } from '../ui/Popover';

const DECISIONS: Record<ApprovalDecision, string> = {
  approve: 'You approved this',
  request_changes: 'You requested changes',
  comment: 'You commented',
  resolved_locally: 'You resolved this locally',
  pending: 'You reviewed this',
};

export interface MenuEntry {
  label: string;
  hint?: string;
  disabled?: boolean;
  onSelect: () => void;
}

interface RoundControlProps {
  entries: RoundEntry[];
  currentKey: string;
  onOpen: (entry: RoundEntry) => void;
}

/** Walks through the finished AI reviews that have no decision yet. */
const RoundControl: React.FC<RoundControlProps> = ({ entries, currentKey, onOpen }) => {
  const index = entries.findIndex((entry) => entry.key === currentKey);
  if (entries.length === 0 || (entries.length === 1 && index === 0)) return null;
  const previous = index > 0 ? entries[index - 1] : null;
  const next = entries[index + 1] ?? null;
  return (
    <div role="group" aria-label="Ready reviews" className="flex items-center whitespace-nowrap text-zinc-700">
      <button
        type="button"
        disabled={!previous}
        onClick={() => previous && onOpen(previous)}
        aria-label="Previous ready review"
        title={previous?.title}
        className="ui-icon-button"
      >
        <ChevronLeft className="h-4 w-4" strokeWidth={1.4} aria-hidden />
      </button>
      <span className="tabular-nums">{index < 0 ? `${entries.length} ready` : `${index + 1} of ${entries.length} ready`}</span>
      <button
        type="button"
        disabled={!next}
        onClick={() => next && onOpen(next)}
        aria-label="Next ready review"
        title={next?.title}
        className="ui-icon-button"
      >
        <ChevronRight className="h-4 w-4" strokeWidth={1.4} aria-hidden />
      </button>
    </div>
  );
};

interface ReviewHeaderProps extends RoundControlProps {
  pullRequest: PullRequest;
  lastDecision: ReviewSession | null;
  now: number;
  menu: MenuEntry[];
  onBack: () => void;
  onApprove: () => void;
  onRequestChanges: () => void;
}

/** Stays at the top while the page scrolls, so a decision is always one click away. */
export const ReviewHeader: React.FC<ReviewHeaderProps> = ({
  pullRequest,
  lastDecision,
  now,
  menu,
  onBack,
  onApprove,
  onRequestChanges,
  ...round
}) => {
  const sentinel = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting));
    observer.observe(sentinel.current!);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div ref={sentinel} aria-hidden className="-mt-px h-px" />
      <header
        className={`sticky top-0 z-10 -ml-4 -mr-2 flex items-start gap-3 rounded-[26px] border py-2.5 pl-2.5 pr-2 transition-colors ${
          stuck ? 'border-line bg-surface' : 'border-transparent'
        }`}
      >
        <button type="button" onClick={onBack} aria-label="Back" title="Back" className="ui-icon-button">
          <ArrowLeft className="h-4 w-4" strokeWidth={1.4} aria-hidden />
        </button>
        <div className="min-w-0 flex-1 select-text pt-0.5">
          <h2 className={`break-words text-xl font-normal leading-7 tracking-[-0.015em] text-zinc-900 ${stuck ? 'line-clamp-1' : 'line-clamp-3'}`} title={pullRequest.title}>
            <bdi>{pullRequest.title}</bdi>
          </h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-600">
            <span className="inline-flex items-center gap-1.5">
              <Avatar login={pullRequest.author} url={pullRequest.authorAvatarUrl} size={16} />
              {pullRequest.author}
            </span>
            <span className="break-all" title={pullRequest.repositoryId}>
              <span className="hidden xl:inline">{pullRequest.repoOwner}/</span>
              {pullRequest.repoName} #{pullRequest.prNumber}
            </span>
            {!stuck && (
              <span className="hidden break-all xl:inline">
                {pullRequest.branchName} into {pullRequest.targetBranch}
              </span>
            )}
            {lastDecision && (
              <span className="text-zinc-900">
                {DECISIONS[sessionDecision(lastDecision)]} {relativeAge(lastDecision.reviewedAt, now)}
              </span>
            )}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <RoundControl {...round} />
          <button type="button" onClick={onRequestChanges} className="ui-button-secondary !px-4 !py-1.5">
            Request changes
          </button>
          <button type="button" onClick={onApprove} className="ui-button-primary !px-4 !py-1.5">
            Approve
          </button>
          <Popover
            label="More actions"
            width={240}
            trigger={(props) => (
              <button type="button" {...props} aria-label="More actions" title="More" className="ui-icon-button">
                <MoreHorizontal className="h-4 w-4" strokeWidth={1.4} aria-hidden />
              </button>
            )}
          >
            {(close) =>
              menu.map(({ label, hint, disabled, onSelect }) => (
                <button
                  key={label}
                  type="button"
                  role="menuitem"
                  disabled={disabled}
                  onClick={() => {
                    close();
                    onSelect();
                  }}
                  className="ui-menu-item justify-between"
                >
                  {label}
                  {hint && <span className="text-xs text-zinc-600">{hint}</span>}
                </button>
              ))
            }
          </Popover>
        </div>
      </header>
    </>
  );
};
