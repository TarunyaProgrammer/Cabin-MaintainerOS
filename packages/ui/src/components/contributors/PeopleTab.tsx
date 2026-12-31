import React, { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from 'lucide-react';
import type { ContributorPolicy, ContributorSnapshot, ItemRef } from '@cabin/shared';
import {
  formatAge,
  formatHours,
  issueUrl,
  itemKey,
  PeopleSort,
  PeopleSortKey,
  profileUrl,
  pullUrl,
  sortPeople,
} from '../../lib/contributors';
import { ExternalLink } from './ExternalLink';

const COLUMNS: { key: PeopleSortKey; label: string }[] = [
  { key: 'login', label: 'Person' },
  { key: 'open', label: 'Open PRs' },
  { key: 'merged', label: 'Merged' },
  { key: 'claims', label: 'Claims' },
  { key: 'response', label: 'First response' },
  { key: 'lastActive', label: 'Last active' },
];

const ItemList: React.FC<{ title: string; items: ItemRef[]; url: (ref: ItemRef) => string; empty: string }> = ({
  title,
  items,
  url,
  empty,
}) => (
  <div>
    <h3 className="font-semibold text-slate-800">{title}</h3>
    {items.length === 0 ? (
      <p className="text-slate-600">{empty}</p>
    ) : (
      <ul>
        {items.map((item) => (
          <li key={itemKey(item)}>
            <ExternalLink url={url(item)}>
              {item.repo} #{item.number}
            </ExternalLink>
          </li>
        ))}
      </ul>
    )}
  </div>
);

export const PeopleTab: React.FC<{ snapshot: ContributorSnapshot; policy: ContributorPolicy; now: number }> = ({
  snapshot,
  policy,
  now,
}) => {
  const [sort, setSort] = useState<PeopleSort>({ key: 'lastActive', descending: true });
  const [expanded, setExpanded] = useState<string | null>(null);

  if (snapshot.contributors.length === 0) {
    return (
      <p className="rounded-2xl border border-slate-200 bg-appSurface px-6 py-10 text-center text-slate-600">
        Nobody else has opened a pull request or claimed an issue in the last 180 days.
      </p>
    );
  }

  const sortBy = (key: PeopleSortKey) =>
    setSort((current) => ({ key, descending: current.key === key ? !current.descending : key !== 'login' }));

  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-appSurface">
      <table className="w-full text-left">
        <caption className="sr-only">Contributors of the last 180 days</caption>
        <thead className="border-b border-slate-200 text-slate-600">
          <tr>
            {COLUMNS.map(({ key, label }) => (
              <th
                key={key}
                scope="col"
                aria-sort={sort.key === key ? (sort.descending ? 'descending' : 'ascending') : 'none'}
                className="px-2 py-2 align-bottom font-semibold first:pl-4 last:pr-4"
              >
                <button
                  type="button"
                  onClick={() => sortBy(key)}
                  className="inline-flex items-center gap-1 rounded text-left hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brandGreen"
                >
                  {label}
                  {sort.key === key &&
                    (sort.descending ? <ArrowDown aria-hidden className="h-3 w-3" /> : <ArrowUp aria-hidden className="h-3 w-3" />)}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {sortPeople(snapshot.contributors, sort).map((person) => {
            const isOpen = expanded === person.login;
            const isOverLimit = person.activeClaims.length > policy.maxActiveClaims;
            const Chevron = isOpen ? ChevronDown : ChevronRight;
            return (
              <React.Fragment key={person.login}>
                <tr className="tabular-nums hover:bg-slate-50">
                  <th scope="row" className="py-2 pl-3 pr-2 font-semibold text-slate-900">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setExpanded(isOpen ? null : person.login)}
                      className="flex items-center gap-1.5 rounded text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-brandGreen"
                    >
                      <Chevron aria-hidden className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      {person.avatarUrl && <img src={person.avatarUrl} alt="" className="h-5 w-5 shrink-0 rounded-full" />}
                      <span className="break-all">{person.login}</span>
                    </button>
                  </th>
                  <td className="px-2 py-2">{person.openPullRequests.length}</td>
                  <td className="px-2 py-2">{person.mergedCount}</td>
                  <td className={`whitespace-nowrap px-2 py-2 ${isOverLimit ? 'font-semibold text-amber-800' : ''}`}>
                    {person.activeClaims.length} / {policy.maxActiveClaims}
                    {isOverLimit && <span className="block">Over limit</span>}
                  </td>
                  <td className="px-2 py-2">{formatHours(person.medianFirstResponseHours)}</td>
                  <td className="py-2 pl-2 pr-4">{formatAge(person.lastActiveAt, now)}</td>
                </tr>
                {isOpen && (
                  <tr className="bg-slate-50">
                    <td colSpan={COLUMNS.length} className="px-4 py-3">
                      <div className="flex flex-wrap gap-x-10 gap-y-3 leading-relaxed">
                        <ItemList title="Open pull requests" items={person.openPullRequests} url={pullUrl} empty="None" />
                        <ItemList title="Assigned issues" items={person.activeClaims} url={issueUrl} empty="None" />
                        <div>
                          <h3 className="font-semibold text-slate-800">History</h3>
                          <p>
                            {person.mergedCount} merged, {person.closedUnmergedCount} closed without merging
                          </p>
                          <p>First seen {new Date(person.firstSeenAt).toLocaleDateString()}</p>
                          <ExternalLink url={profileUrl(person.login)}>GitHub profile</ExternalLink>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
