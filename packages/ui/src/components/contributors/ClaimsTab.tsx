import React, { useState } from 'react';
import type { ClaimState, ContributorPolicy, ContributorSnapshot, IssueClaim } from '@cabin/shared';
import { useContributorsStore } from '../../contributors-store';
import { claimCounts, daysSince, formatAge, groupClaims, itemKey, needsOverride, pullUrl } from '../../lib/contributors';
import { ConfirmDialog } from './ConfirmDialog';
import { ExternalLink } from './ExternalLink';

const GROUPS: Record<ClaimState, { title: string; hint: string }> = {
  unassigned_request: { title: 'Waiting for you', hint: 'Somebody asked, nobody is assigned.' },
  inactive: { title: 'Inactive', hint: 'Assigned, but no activity and no open pull request.' },
  in_review: { title: 'In review', hint: 'An open pull request closes the issue.' },
  active: { title: 'In progress', hint: 'Assigned, with recent activity.' },
};

type Pending = { type: 'assign' | 'unassign'; claim: IssueClaim; login: string };

const SmallButton: React.FC<{ busy: boolean; blocked: boolean; onClick: () => void; children: React.ReactNode }> = ({
  busy,
  blocked,
  onClick,
  children,
}) => (
  <button
    type="button"
    aria-disabled={busy || blocked}
    onClick={() => !busy && !blocked && onClick()}
    className="ui-button-secondary !px-3 !py-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brandGreen aria-disabled:cursor-default aria-disabled:opacity-60"
  >
    {busy ? 'Working…' : children}
  </button>
);

const ClaimRow: React.FC<{ claim: IssueClaim; now: number; onAct: (action: Pending) => void }> = ({ claim, now, onAct }) => {
  const key = itemKey(claim);
  const running = useContributorsStore((state) => state.running[key]);
  const note = useContributorsStore((state) => state.notes[key]);
  const isFree = claim.assignees.length === 0;
  const blocked = Boolean(running) || Boolean(note?.ok);

  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <ExternalLink url={claim.url} className="min-w-0 break-words !text-slate-900">
          {claim.title}
        </ExternalLink>
        <span className="text-slate-600">
          {claim.repo} #{claim.number}
        </span>
      </div>

      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-slate-600">
        {claim.linkedPullRequests.length > 0 && (
          <span>
            Pull request{' '}
            {claim.linkedPullRequests.map((number, index) => (
              <React.Fragment key={number}>
                {index > 0 && ', '}
                <ExternalLink url={pullUrl({ ...claim, number })}>#{number}</ExternalLink>
              </React.Fragment>
            ))}
          </span>
        )}
        {claim.state === 'inactive' && (
          <span className="font-semibold text-amber-800">{daysSince(claim.lastActivityAt, now)} days idle</span>
        )}
        {claim.state === 'active' && <span>Active {formatAge(claim.lastActivityAt, now)}</span>}
        {isFree && claim.requests.length === 0 && <span>Nobody assigned</span>}
      </div>

      {claim.assignees.map((login) => (
        <div key={login} className="mt-2 flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1">
            Assigned to <strong className="font-semibold text-slate-800">@{login}</strong>
          </span>
          {claim.state === 'inactive' && (
            <SmallButton busy={running === login} blocked={blocked} onClick={() => onAct({ type: 'unassign', claim, login })}>
              Unassign @{login}
            </SmallButton>
          )}
        </div>
      ))}

      {claim.requests.map((request) => (
        <div key={request.login} className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-[180px] flex-1 break-words leading-relaxed">
            <strong className="font-semibold text-slate-800">@{request.login}</strong>{' '}
            <ExternalLink url={request.commentUrl} label={`Comment by ${request.login}`}>
              asked {formatAge(request.requestedAt, now)}
            </ExternalLink>
            <span className="text-slate-600">: {request.excerpt}</span>
          </p>
          {isFree && (
            <SmallButton
              busy={running === request.login}
              blocked={blocked}
              onClick={() => onAct({ type: 'assign', claim, login: request.login })}
            >
              Assign @{request.login}
            </SmallButton>
          )}
        </div>
      ))}

      {note && (
        <p
          role={note.ok ? 'status' : 'alert'}
          className={`mt-2 break-words rounded-lg px-3 py-2 ${note.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-50 text-rose-800'}`}
        >
          {note.message}
        </p>
      )}
    </li>
  );
};

export const ClaimsTab: React.FC<{ snapshot: ContributorSnapshot; policy: ContributorPolicy; now: number }> = ({
  snapshot,
  policy,
  now,
}) => {
  const { assign, unassign } = useContributorsStore();
  const [pending, setPending] = useState<Pending | null>(null);
  const [override, setOverride] = useState(false);

  const count = pending ? claimCounts(snapshot.contributors).get(pending.login.toLowerCase()) ?? 0 : 0;
  const overLimit = pending?.type === 'assign' && needsOverride(count, policy);
  const close = () => {
    setPending(null);
    setOverride(false);
  };

  if (snapshot.claims.length === 0) {
    return (
      <p className="rounded-2xl border border-slate-200 bg-appSurface px-6 py-10 text-center text-slate-600">
        No claims on your open issues. Comments such as “I would like to take this” appear here.
      </p>
    );
  }

  return (
    <div className="space-y-5">
      {groupClaims(snapshot.claims).map(({ state, claims }) => (
        <section key={state} aria-labelledby={`claims-${state}`}>
          <h2 id={`claims-${state}`} className="mb-2 text-sm font-semibold text-slate-900">
            {GROUPS[state].title} <span className="font-normal text-slate-600">{claims.length}</span>
            <span className="ml-2 text-xs font-normal text-slate-600">{GROUPS[state].hint}</span>
          </h2>
          <ul className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-appSurface">
            {claims.map((claim) => (
              <ClaimRow key={itemKey(claim)} claim={claim} now={now} onAct={setPending} />
            ))}
          </ul>
        </section>
      ))}

      {pending && (
        <ConfirmDialog
          title={
            pending.type === 'assign'
              ? `Assign @${pending.login} to #${pending.claim.number}?`
              : `Unassign @${pending.login} from #${pending.claim.number}?`
          }
          confirmLabel={pending.type === 'assign' ? 'Assign' : 'Unassign'}
          confirmDisabled={overLimit && !override}
          onClose={close}
          onConfirm={() => {
            const { type, claim, login } = pending;
            close();
            void (type === 'assign' ? assign(claim, login, overLimit && override) : unassign(claim, login));
          }}
        >
          <p className="break-words">{pending.claim.title}</p>
          <p>
            {pending.type === 'assign'
              ? `They have ${count} of ${policy.maxActiveClaims} claims. GitHub notifies them.`
              : 'The issue becomes free for others. No comment is posted.'}
          </p>
          {overLimit && (
            <label className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
              <input
                type="checkbox"
                checked={override}
                onChange={(event) => setOverride(event.target.checked)}
                className="mt-0.5 h-4 w-4 accent-brandGreen"
              />
              <span>Assign anyway. This goes past your limit of {policy.maxActiveClaims}.</span>
            </label>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
};
