import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, ArrowUpRight, Check, History as HistoryIcon, MessageCircle, X, type LucideIcon } from 'lucide-react';
import type { ApprovalDecision } from '@cabin/shared';
import { useCabinStore } from '../store';
import { sessionDecision } from '../lib/decisions';
import { openOnGitHub } from '../lib/github';
import { reviewPath } from '../lib/routes';
import { EmptyState } from './ui/EmptyState';

const DECISIONS: Record<ApprovalDecision, { name: string; icon: LucideIcon; tone: string }> = {
  approve: { name: 'Approved', icon: Check, tone: 'bg-ink text-onInk' },
  request_changes: { name: 'Changes requested', icon: X, tone: 'border border-rose-700 text-rose-700' },
  comment: { name: 'Commented', icon: MessageCircle, tone: 'border border-zinc-600 text-zinc-800' },
  resolved_locally: { name: 'Resolved locally', icon: Archive, tone: 'border border-zinc-600 text-zinc-800' },
  pending: { name: 'Pending', icon: MessageCircle, tone: 'border border-zinc-600 text-zinc-800' },
};

export const History: React.FC = () => {
  const { history, loadingHistory, loadHistory } = useCabinStore();
  const navigate = useNavigate();

  useEffect(() => {
    loadHistory();
  }, []);

  if (loadingHistory && history.length === 0) {
    return (
      <div role="status" className="ui-panel space-y-5 p-6">
        <span className="sr-only">Loading your review history…</span>
        {[60, 42, 52].map((width) => (
          <div key={width} className="ui-skeleton h-4" style={{ width: `${width}%` }} aria-hidden />
        ))}
      </div>
    );
  }

  if (history.length === 0) {
    return (
      <EmptyState
        icon={HistoryIcon}
        title="No reviews yet"
        detail="Every review you submit from Cabin, and every one you resolve locally, is listed here."
      />
    );
  }

  return (
    <ul className="ui-panel divide-y divide-zinc-200 px-5 py-1">
      {history.map((session) => {
        const { name, icon: Icon, tone } = DECISIONS[sessionDecision(session)];
        const id = `${session.repoOwner}/${session.repoName}`;
        return (
          <li key={session.id} className="flex items-center gap-4 py-3.5">
            <span className={`inline-flex w-44 shrink-0 items-center gap-2 rounded-full px-3 py-1 text-xs ${tone}`}>
              <Icon className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
              {name}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-zinc-900">
                {id} #{session.prNumber}
              </p>
              <p className="truncate text-xs text-zinc-600" title={session.aiSummary}>
                {session.aiSummary || 'No review comment recorded.'}
              </p>
            </div>
            <span className="hidden shrink-0 text-right text-xs text-zinc-600 md:block">
              <time dateTime={session.reviewedAt}>{new Date(session.reviewedAt).toLocaleString()}</time>
              {!session.reviewResult && <span className="block">No AI review</span>}
            </span>
            <button
              type="button"
              onClick={() => navigate(reviewPath(session.repoOwner, session.repoName, session.prNumber), { state: { from: '/history' } })}
              aria-label={`Review ${id} #${session.prNumber} again`}
              className="ui-button-secondary !px-4 !py-1.5"
            >
              Review again
            </button>
            <button
              type="button"
              onClick={() => openOnGitHub(id, `/pull/${session.prNumber}`)}
              aria-label={`Open ${id} #${session.prNumber} on GitHub`}
              title="Open on GitHub"
              className="ui-icon-button"
            >
              <ArrowUpRight className="h-4 w-4" strokeWidth={1.4} aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
};
