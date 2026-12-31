import React, { useRef, useState } from 'react';
import { CheckCircle, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { AutomationProposal } from '@cabin/shared';
import { useAutomationStore } from '../../automation-store';
import { useCabinStore } from '../../store';
import { approveLabel, isWaitingForDecision } from '../../lib/automation';
import { ErrorText, listClass, smallSecondary } from './parts';
import { ProposalRow } from './ProposalRow';

const RECENT = 10;

export const Approvals: React.FC<{ onOpenRules: () => void }> = ({ onOpenRules }) => {
  const { proposals, rules, checking, checkError, capped, check } = useAutomationStore();
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const [message, setMessage] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  const waiting = proposals.filter(isWaitingForDecision);
  const decided = proposals
    .filter((p) => !isWaitingForDecision(p))
    .sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? ''))
    .slice(0, RECENT);
  const anyEnabled = rules.some((rule) => rule.enabled);

  const onDecided = ({ status, target }: AutomationProposal) => {
    setMessage(`${status === 'done' ? 'Done' : 'Dismissed'}: ${target.owner}/${target.repo}#${target.number}`);
    heading.current?.focus(); // The row with the focused button is gone
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 ref={heading} tabIndex={-1} className="text-sm font-semibold text-slate-900 outline-none">
          {waiting.length === 0 ? 'Nothing to approve' : `${waiting.length} waiting for you`}
        </h2>
        <button
          type="button"
          onClick={() => void check()}
          disabled={checking}
          className={`${smallSecondary} flex items-center gap-1.5`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} aria-hidden />
          {checking ? 'Checking…' : 'Check rules now'}
        </button>
      </div>
      <p role="status" className={message ? 'text-xs text-slate-600' : 'sr-only'}>
        {message}
      </p>

      {!hasToken && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          No GitHub token is saved, so nothing can be sent.{' '}
          <Link to="/settings" className="font-semibold underline">
            Add one in Settings
          </Link>
        </p>
      )}
      {checkError && <ErrorText>{checkError}</ErrorText>}
      {capped && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Your rules found more than 50 new cases, so only the first 50 were added. Check again to add more, or limit your
          rules.
        </p>
      )}

      {waiting.length > 0 ? (
        <ul className={listClass}>
          {waiting.map((proposal) => (
            <ProposalRow key={proposal.id} proposal={proposal} onDecided={onDecided} />
          ))}
        </ul>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
          <CheckCircle className="mx-auto h-8 w-8 text-slate-400" aria-hidden />
          <p className="mx-auto mt-3 max-w-md text-xs leading-relaxed text-slate-600">
            {anyEnabled
              ? 'Your rules found nothing new. When they do, you will see the exact comment or change here first.'
              : 'All rules start switched off. Turn on the ones you want. They suggest comments and changes here, and nothing reaches GitHub until you approve it.'}
          </p>
          {!anyEnabled && (
            <button type="button" onClick={onOpenRules} className="ui-button-primary mt-4">
              Choose rules
            </button>
          )}
        </div>
      )}

      {decided.length > 0 && (
        <section className="space-y-2 pt-2">
          <h2 className="text-xs font-semibold text-slate-700">Recent decisions</h2>
          <ul className="space-y-1.5">
            {decided.map((p) => (
              <li key={p.id} className="flex items-baseline gap-2 text-xs text-slate-600">
                <span className={`w-16 shrink-0 font-semibold ${p.status === 'done' ? 'text-brandGreen' : 'text-slate-500'}`}>
                  {p.status === 'done' ? 'Done' : 'Dismissed'}
                </span>
                <span className="min-w-0 flex-1 truncate" title={p.targetTitle}>
                  {approveLabel(p)} · {p.target.owner}/{p.target.repo}#{p.target.number} {p.targetTitle}
                </span>
                {p.decidedAt && (
                  <time dateTime={p.decidedAt} className="shrink-0 text-slate-500">
                    {new Date(p.decidedAt).toLocaleDateString()}
                  </time>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};
