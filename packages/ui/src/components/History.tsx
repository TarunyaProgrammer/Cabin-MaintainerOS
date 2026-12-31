import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, ArrowUpRight, Check, History as HistoryIcon, MessageCircle, X, type LucideIcon } from 'lucide-react';
import type { ApprovalDecision } from '@cabin/shared';
import { useNow } from '../hooks';
import { useCabinStore } from '../store';
import { groupByDay } from '../lib/days';
import { sessionDecision } from '../lib/decisions';
import { openOnGitHub } from '../lib/github';
import { reviewPath } from '../lib/routes';
import { EmptyState } from './ui/EmptyState';

const DECISIONS: Record<ApprovalDecision, { name: string; icon: LucideIcon; tone: string }> = {
  approve: { name: 'Approved', icon: Check, tone: 'text-zinc-900' },
  request_changes: { name: 'Changes requested', icon: X, tone: 'text-rose-700' },
  comment: { name: 'Commented', icon: MessageCircle, tone: 'text-zinc-700' },
  resolved_locally: { name: 'Resolved locally', icon: Archive, tone: 'text-zinc-700' },
  pending: { name: 'Pending', icon: MessageCircle, tone: 'text-zinc-700' },
};

export const History: React.FC = () => {
  const { history, loadingHistory, loadHistory } = useCabinStore();
  const navigate = useNavigate();
  const now = useNow(60_000);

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
    <div className="space-y-6">
      {groupByDay(history, (session) => session.reviewedAt, now).map(({ label, items }) => (
        <section key={label} aria-label={label}>
          <h2 className="ui-section-title mb-2">{label}</h2>
          <ul className="ui-panel divide-y divide-zinc-200 px-5 py-1">
            {items.map((session) => {
              const { name, icon: Icon, tone } = DECISIONS[sessionDecision(session)];
              const id = `${session.repoOwner}/${session.repoName}`;
              const reviewed = new Date(session.reviewedAt);
              return (
                <li key={session.id} className="ui-row flex min-h-[48px] items-center gap-4">
                  <span className={`inline-flex w-40 shrink-0 items-center gap-2 ${tone}`}>
                    <Icon className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden />
                    {name}
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate(reviewPath(session.repoOwner, session.repoName, session.prNumber), { state: { from: '/history' } })}
                    title={`Open the review of ${id} #${session.prNumber}`}
                    className="ui-focus shrink-0 rounded text-zinc-900 underline-offset-4 hover:underline"
                  >
                    {session.repoName} #{session.prNumber}
                  </button>
                  <span className="min-w-0 flex-1 truncate text-zinc-600" title={session.aiSummary}>
                    {session.aiSummary}
                  </span>
                  <button
                    type="button"
                    onClick={() => openOnGitHub(id, `/pull/${session.prNumber}`)}
                    aria-label={`Open ${id} #${session.prNumber} on GitHub`}
                    title="Open on GitHub"
                    className="ui-icon-button ui-reveal"
                  >
                    <ArrowUpRight className="h-4 w-4" strokeWidth={1.4} aria-hidden />
                  </button>
                  <time dateTime={session.reviewedAt} title={reviewed.toLocaleString()} className="shrink-0 text-xs tabular-nums text-zinc-600">
                    {reviewed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </time>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
};
