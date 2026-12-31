import React, { useState } from 'react';
import type { PullOverlap } from '@cabin/shared';
import { issueUrl, pullUrl } from '../../lib/contributors';
import { ExternalLink } from './ExternalLink';

const VISIBLE_PATHS = 5;
const PAGE = 50;

const OverlapRow: React.FC<{ overlap: PullOverlap }> = ({ overlap }) => {
  const [expanded, setExpanded] = useState(false);
  const { owner, repo, kind, pullRequests, shared } = overlap;
  const visible = expanded ? shared : shared.slice(0, VISIBLE_PATHS);

  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-semibold text-slate-900">{kind === 'same_issue' ? 'Same issue' : 'Same files'}</span>
        <span>
          <ExternalLink url={pullUrl({ owner, repo, number: pullRequests[0] })}>#{pullRequests[0]}</ExternalLink>
          {' and '}
          <ExternalLink url={pullUrl({ owner, repo, number: pullRequests[1] })}>#{pullRequests[1]}</ExternalLink>
        </span>
        <span className="text-slate-600">{repo}</span>
      </div>
      {kind === 'same_issue' ? (
        <p className="mt-1">
          Both close{' '}
          {shared.map((issue, index) => (
            <React.Fragment key={issue}>
              {index > 0 && ', '}
              <ExternalLink url={issueUrl({ owner, repo, number: Number(issue.slice(1)) })}>{issue}</ExternalLink>
            </React.Fragment>
          ))}
        </p>
      ) : (
        <ul className="mt-1 space-y-0.5 font-mono text-slate-700">
          {visible.map((path) => (
            <li key={path} className="break-all">
              {path}
            </li>
          ))}
        </ul>
      )}
      {kind === 'same_files' && shared.length > VISIBLE_PATHS && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="mt-1 font-medium text-brandGreen hover:underline"
        >
          {expanded ? 'Show fewer' : `Show all ${shared.length} files`}
        </button>
      )}
    </li>
  );
};

export const OverlapsTab: React.FC<{ overlaps: PullOverlap[] }> = ({ overlaps }) => {
  const [limit, setLimit] = useState(PAGE);
  if (overlaps.length === 0) {
    return (
      <p className="rounded-2xl border border-slate-200 bg-appSurface px-6 py-10 text-center text-slate-600">
        No open pull requests close the same issue or change the same files.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-appSurface">
        {overlaps.slice(0, limit).map((overlap) => (
          <OverlapRow key={`${overlap.owner}/${overlap.repo}/${overlap.kind}/${overlap.pullRequests.join('-')}`} overlap={overlap} />
        ))}
      </ul>
      {overlaps.length > limit && (
        <button type="button" className="ui-button-secondary" onClick={() => setLimit(limit + PAGE)}>
          Show more ({overlaps.length - limit} left)
        </button>
      )}
    </div>
  );
};
