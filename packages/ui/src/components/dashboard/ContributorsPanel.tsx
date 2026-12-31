import React, { useMemo } from 'react';
import { GitPullRequest, LineChart, UserCheck, Users } from 'lucide-react';
import type { RepoOverview, WorkspaceOverview } from '@cabin/shared';
import { repositoryName } from '../../lib/inbox';
import { repoId, sameId } from '../../lib/repos';
import { activePerWeek, issueProgress, mergedPerWeek, peopleOf, type Person } from '../../lib/stats';
import { AvatarStack } from '../ui/Avatar';
import { FoldForm } from './shapes';
import { StripeBars } from './StripeBars';
import { TrendChart } from './TrendChart';

const DAY = 86_400_000;
const TREND_WEEKS = 8;

const Stat: React.FC<{ icon: React.ElementType; label: string; children: React.ReactNode }> = ({ icon: Icon, label, children }) => (
  <div className="flex items-center gap-3">
    <span className="ui-disc h-9 w-9">
      <Icon className="h-4 w-4" strokeWidth={1.35} aria-hidden />
    </span>
    <div>
      <dt className="text-xs text-zinc-700">{label}</dt>
      <dd className="flex items-center gap-2.5 text-[17px] leading-6 tabular-nums text-ink">{children}</dd>
    </div>
  </div>
);

const RepoColumn: React.FC<{ repo: RepoOverview; people: Person[] }> = ({ repo, people }) => {
  const progress = issueProgress(repo);
  const total = repo.openIssues + repo.closedIssues;
  const percent = progress === null ? 0 : Math.round(progress * 100);
  return (
    <div className="flex min-w-0 flex-col">
      <h3 className="truncate text-[15px] font-normal" title={repoId(repo)}>
        {repo.repo}
      </h3>
      <p className="mt-0.5 truncate text-xs text-onInkMuted">{repo.description || 'No description'}</p>
      <div className="my-auto py-3">
        {people.length > 0 ? (
          <AvatarStack people={people} size={36} className="ring-2 ring-ink" />
        ) : (
          <p className="text-onInkMuted">No contributors yet</p>
        )}
      </div>
      <div className="flex justify-between text-xs">
        <span>{total === 0 ? 'No issues yet' : 'Issues closed'}</span>
        {total > 0 && (
          <span className="tabular-nums">
            {repo.closedIssues} of {total}, {percent}%
          </span>
        )}
      </div>
      <div
        role={total > 0 ? 'progressbar' : undefined}
        aria-label={total > 0 ? `Issues closed in ${repo.repo}` : undefined}
        aria-valuenow={total > 0 ? percent : undefined}
        aria-valuemin={total > 0 ? 0 : undefined}
        aria-valuemax={total > 0 ? 100 : undefined}
        className="mt-2 h-[3px] rounded-full bg-onInk/30"
      >
        <div className="h-full rounded-full bg-onInk" style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-3 flex gap-5 text-[13px] tabular-nums">
        <span className="flex items-center gap-1.5" title="Open pull requests">
          <GitPullRequest className="h-[18px] w-[18px]" strokeWidth={1.35} aria-hidden />
          {repo.openPullRequests}
          <span className="sr-only"> open pull requests</span>
        </span>
        <span className="flex items-center gap-1.5" title="Contributors with a pull request in the last 12 months">
          <Users className="h-[18px] w-[18px]" strokeWidth={1.35} aria-hidden />
          {people.length}
          <span className="sr-only"> contributors</span>
        </span>
      </p>
    </div>
  );
};

interface ContributorsPanelProps {
  overview: WorkspaceOverview;
  repositories: RepoOverview[];
  now: number;
}

export const ContributorsPanel: React.FC<ContributorsPanelProps> = ({ overview, repositories, now }) => {
  const { pullHistory: pulls, viewer } = overview;
  const owner = viewer?.login ?? null;
  const featured = repositories.slice(0, 2);

  const stats = useMemo(() => {
    const people = peopleOf(pulls, owner);
    const since = now - 30 * DAY;
    return {
      total: people.length,
      recent: people.filter((person) => person.firstAt >= since).length,
      active: people.filter((person) => person.lastAt >= since).length,
      trend: activePerWeek(pulls, TREND_WEEKS, now, owner),
      weeks: mergedPerWeek(pulls, TREND_WEEKS, now),
    };
  }, [pulls, owner, now]);

  const peopleIn = (repo: RepoOverview) =>
    peopleOf(pulls.filter((pull) => sameId(repositoryName(pull), repoId(repo))), owner);

  return (
    <section style={{ gridArea: 'people' }} aria-labelledby="people-title" className="flex min-h-0 flex-col rounded-panel border border-surface/80 bg-surface/20 p-4 pt-3">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-2 px-2 pb-3">
        <h2 id="people-title" className="flex items-center gap-3 text-[28px] font-normal tracking-[-0.02em] text-ink">
          Contributors
          {stats.recent > 0 && (
            <span className="ui-count !h-7 px-3 tracking-normal" title={`${stats.recent} opened their first pull request in the last 30 days`}>
              +{stats.recent}
              <span className="sr-only"> new in the last 30 days</span>
            </span>
          )}
        </h2>
        <dl className="ml-auto flex flex-wrap items-center gap-x-7 gap-y-2" title="People with a pull request in the last 12 months, without you and bots">
          <Stat icon={Users} label="Last 12 months">
            {stats.total}
          </Stat>
          <Stat icon={UserCheck} label="Active, 30 days">
            {stats.active}
            {stats.total > 0 && (
              <span className="h-0.5 w-16 bg-zinc-900/15" aria-hidden>
                <span className="block h-full bg-ink" style={{ width: `${(stats.active / stats.total) * 100}%` }} />
              </span>
            )}
          </Stat>
          <Stat icon={LineChart} label="Active per week">
            {stats.trend[stats.trend.length - 1]}
            <span className="block h-6 w-28">
              <TrendChart values={stats.trend} height={24} width={110} label={`Active contributors per week, oldest first: ${stats.trend.join(', ')}`} />
            </span>
          </Stat>
        </dl>
      </div>

      <div className="ui-panel-ink relative min-h-[220px] flex-1 overflow-hidden rounded-[24px]">
        <FoldForm className="pointer-events-none absolute inset-0 h-full w-full" />
        <div className="relative grid h-full grid-cols-[1fr_1fr_1.1fr] gap-10 px-8 py-6">
          {featured.map((repo) => (
            <RepoColumn key={repoId(repo)} repo={repo} people={peopleIn(repo)} />
          ))}
          <div className={featured.length === 0 ? 'col-span-3' : featured.length === 1 ? 'col-span-2' : ''}>
            <StripeBars weeks={stats.weeks} title="Merged per week" />
          </div>
        </div>
      </div>
    </section>
  );
};
