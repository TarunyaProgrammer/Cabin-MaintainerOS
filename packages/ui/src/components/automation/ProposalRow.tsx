import React, { useState } from 'react';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import type { AutomationProposal } from '@cabin/shared';
import { useAutomationStore } from '../../automation-store';
import { approveLabel } from '../../lib/automation';
import { Markdown } from '../Markdown';
import { ErrorText, smallPrimary, smallSecondary } from './parts';

const EffectText: React.FC<{ effect: Exclude<AutomationProposal['effect'], { type: 'comment' }> }> = ({ effect }) => {
  const strong = (text: string) => <strong className="font-semibold text-slate-900">{text}</strong>;
  if (effect.type === 'add_label') return <>Add the label {strong(effect.label)}</>;
  if (effect.type === 'assign') return <>Assign {strong(`@${effect.login}`)} to this issue</>;
  return <>Remove {strong(effect.logins.map((login) => `@${login}`).join(', '))} from the assignees</>;
};

interface Props {
  proposal: AutomationProposal;
  onDecided: (proposal: AutomationProposal) => void;
}

export const ProposalRow: React.FC<Props> = ({ proposal, onDecided }) => {
  const { id, target, effect, status } = proposal;
  const busy = useAutomationStore((state) => state.busy[id]);
  const rowError = useAutomationStore((state) => state.rowErrors[id]);
  const draft = useAutomationStore((state) => state.drafts[id]);
  const { approve, dismiss, setDraft } = useAutomationStore.getState();
  const [editing, setEditing] = useState(false);

  const name = `${target.owner}/${target.repo}#${target.number}`;
  const body = effect.type === 'comment' ? (draft ?? effect.body) : '';
  const error = rowError ?? (status === 'failed' ? proposal.error : undefined);

  const decide = async (action: Promise<AutomationProposal | null>) => {
    const decided = await action;
    if (!decided) return;
    setEditing(false);
    if (decided.status !== 'failed') onDecided(decided);
  };

  return (
    <li className="space-y-2.5 px-4 py-3.5" aria-busy={!!busy}>
      <div className="min-w-0 space-y-0.5">
        <button
          type="button"
          onClick={() => window.electronAPI.openExternal(proposal.targetUrl).catch(console.error)}
          title={`Open ${name} on GitHub`}
          className="flex max-w-full items-baseline gap-1.5 rounded text-left text-[13px] font-semibold text-slate-900 hover:text-brandGreen hover:underline"
        >
          <span className="min-w-0 break-words">{proposal.targetTitle}</span>
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 self-center" aria-hidden />
        </button>
        <p className="text-xs text-slate-500 break-words">
          {name} · Rule: {proposal.ruleName}
        </p>
      </div>

      <p className="text-xs text-slate-700 break-words">{proposal.reason}</p>

      {effect.type !== 'comment' ? (
        <p className="border-l-2 border-brandGreen pl-3 text-xs text-slate-700">
          <EffectText effect={effect} />
        </p>
      ) : editing ? (
        <div className="space-y-2">
          <textarea
            aria-label={`Comment for ${name}`}
            autoFocus
            rows={6}
            maxLength={65536}
            value={body}
            disabled={!!busy}
            onChange={(e) => setDraft(id, e.target.value)}
            className="ui-input block w-full resize-y leading-relaxed"
          />
          <div className="border-l-2 border-slate-200 pl-3 [&_code]:!text-xs">
            <p className="mb-1 text-xs font-semibold text-slate-500">Preview</p>
            <Markdown>{body}</Markdown>
          </div>
        </div>
      ) : (
        <p className="whitespace-pre-wrap break-words border-l-2 border-brandGreen pl-3 text-xs leading-relaxed text-slate-800 select-text">
          {body}
        </p>
      )}

      {error && <ErrorText>{error}</ErrorText>}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!!busy || (effect.type === 'comment' && !body.trim())}
          onClick={() => decide(approve(proposal))}
          aria-label={`${status === 'failed' ? 'Try again: ' : ''}${approveLabel(proposal)}, ${name}`}
          className={`${smallPrimary} flex items-center gap-1.5`}
        >
          {busy === 'sending' && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
          {busy === 'sending' ? 'Sending…' : status === 'failed' ? 'Try again' : approveLabel(proposal)}
        </button>
        {effect.type === 'comment' &&
          (editing ? (
            <>
              <button type="button" disabled={!!busy} onClick={() => setEditing(false)} className={smallSecondary}>
                Done editing
              </button>
              {draft !== undefined && draft !== effect.body && (
                <button type="button" disabled={!!busy} onClick={() => setDraft(id, null)} className={smallSecondary}>
                  Undo changes
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => setEditing(true)}
              aria-label={`Edit comment, ${name}`}
              className={smallSecondary}
            >
              Edit
            </button>
          ))}
        <button
          type="button"
          disabled={!!busy}
          onClick={() => decide(dismiss(id))}
          aria-label={`Dismiss, ${name}`}
          className={smallSecondary}
        >
          {busy === 'dismissing' ? 'Dismissing…' : 'Dismiss'}
        </button>
      </div>
    </li>
  );
};
