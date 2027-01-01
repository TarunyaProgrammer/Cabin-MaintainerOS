import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import type { AiToolId, PullRequest } from '@cabin/shared';
import { useNow } from '../hooks';
import { finishedReviews, itemRef, resolveView, reviewForDecision, runsFor, type AiView } from '../lib/ai';
import { checkRuns, stepError } from '../lib/checks';
import { allFindings, compareFindings } from '../lib/compare';
import { readDiscussion } from '../lib/discussion';
import { openOnGitHub } from '../lib/github';
import { itemKey } from '../lib/inbox';
import { commentSource, NO_EDITS, writingTool, type CommentEdits, type Decision, type Submission } from '../lib/review-comment';
import { isActive, markOutdated, missingPoints, roundEntries, type RoundEntry } from '../lib/review-jobs';
import { isSamePullRequest, parseReviewParams, reviewBackPath, reviewPath, type PullRequestRef } from '../lib/routes';
import { useReviewJobsStore } from '../review-jobs-store';
import { useCabinStore } from '../store';
import { ChecksTab } from './review/ChecksTab';
import { choresFor, rememberChore, type ChoreKind } from './review/chores';
import { DecisionDialog } from './review/DecisionDialog';
import { DescriptionTab } from './review/DescriptionTab';
import { DiscussionTab } from './review/DiscussionTab';
import { FindingsTab } from './review/FindingsTab';
import { ReviewHeader, type MenuEntry } from './review/ReviewHeader';
import { RunReview } from './review/RunReview';
import { SideColumn } from './review/SideColumn';
import { ResolveLocallyDialog } from './ResolveLocallyDialog';
import { EmptyState } from './ui/EmptyState';

const TABS = { findings: 'Findings', description: 'Description', discussion: 'Discussion', checks: 'Checks' };
type Tab = keyof typeof TABS;
const TAB_IDS = Object.keys(TABS) as Tab[];

type Outcome = Decision | 'RESOLVE_LOCALLY';

const SENT: Record<Outcome, string> = {
  APPROVE: 'Approved on GitHub.',
  REQUEST_CHANGES: 'Changes requested on GitHub.',
  COMMENT: 'Comment posted on GitHub.',
  RESOLVE_LOCALLY: 'Resolved locally and moved to your history.',
};

const PageMessage: React.FC<{ title: string; detail?: string | null; onRetry?: () => void }> = ({ title, detail, onRetry }) => {
  const navigate = useNavigate();
  const backPath = reviewBackPath(useLocation().state);
  return (
    <EmptyState role="alert" icon={AlertTriangle} title={title} detail={detail}>
      <button type="button" onClick={() => navigate(backPath)} className="ui-button-secondary">
        Go back
      </button>
      {onRetry && (
        <button type="button" onClick={onRetry} className="ui-button-primary">
          Try again
        </button>
      )}
    </EmptyState>
  );
};

const Loading: React.FC = () => (
  <div role="status" className="space-y-6 pt-3">
    <span className="sr-only">Loading the pull request…</span>
    <div className="ui-skeleton h-5 w-1/2" aria-hidden />
    <div className="ui-panel space-y-5 p-6" aria-hidden>
      {[60, 82, 74, 40].map((width) => (
        <div key={width} className="ui-skeleton h-4" style={{ width: `${width}%` }} />
      ))}
    </div>
  </div>
);

export const ReviewPage: React.FC = () => {
  const target = parseReviewParams(useParams());
  if (!target) {
    return <PageMessage title="Pull request not found" detail="This link does not point to a valid pull request." />;
  }
  // The key gives every PR its own drafts and dialogs.
  return <ReviewLoader key={reviewPath(target.owner, target.repo, target.prNumber)} target={target} />;
};

const ReviewLoader: React.FC<{ target: PullRequestRef }> = ({ target }) => {
  const { fetchAndSetActivePR, resetActiveReview, loadHistory } = useCabinStore.getState();
  const { loadStatus, loadError, pullRequest } = useCabinStore((state) => state.activeReview);
  const load = () => fetchAndSetActivePR(target.owner, target.repo, target.prNumber);

  useEffect(() => {
    void load();
    void loadHistory();
    return resetActiveReview;
  }, []);

  // The store can still hold the previous PR during the first render of a new one.
  if (pullRequest && isSamePullRequest(pullRequest, target)) {
    return <ReviewWorkspace target={target} pullRequest={pullRequest} />;
  }
  if (loadStatus === 'not_found') {
    return (
      <PageMessage
        title="Pull request not found"
        detail={`${target.owner}/${target.repo} #${target.prNumber} does not exist, or your token has no access to it.`}
        onRetry={load}
      />
    );
  }
  if (loadStatus === 'error') {
    return <PageMessage title="Could not load the pull request" detail={loadError} onRetry={load} />;
  }
  return <Loading />;
};

const ReviewWorkspace: React.FC<{ target: PullRequestRef; pullRequest: PullRequest }> = ({ target, pullRequest }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const now = useNow();
  const defaultTool = useCabinStore((state) => state.settings.aiTool);
  const history = useCabinStore((state) => state.history);
  const { headSha, loadedAt, discussionSummary, repositoryContext, workerLogs, localPath, copyStep, copyError, prCommitCount, unsignedCommitCount } =
    useCabinStore((state) => state.activeReview);
  const { submitReviewDecision, openLocalFolder, downloadLocalCopy } = useCabinStore.getState();
  const { queue, markSeen, finishRound } = useReviewJobsStore.getState();
  const { jobs, round, decided } = useReviewJobsStore();

  const ref = useMemo(() => itemRef(target), [target.owner, target.repo, target.prNumber]);
  const key = itemKey(ref);
  const runs = useMemo(() => runsFor(markOutdated(jobs, headSha, loadedAt), ref), [jobs, ref, headSha, loadedAt]);
  const [chosenView, setChosenView] = useState<AiView | null>(null);
  const view = resolveView(chosenView, runs, defaultTool);
  const reviewResult = reviewForDecision(view, runs, defaultTool);

  const [chosenTab, setTab] = useState<Tab | null>(null);
  const tab = chosenTab ?? (Object.keys(runs).length > 0 ? 'findings' : 'description');
  const tabButtons = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

  const [dialog, setDialog] = useState<{ decision: Decision; chore?: { kind: ChoreKind; draft: string } } | 'resolve_locally' | null>(null);
  const source = useMemo(() => commentSource(view, runs), [view, runs]);
  // Kept while the dialog is closed, so nothing the user wrote is lost before it is sent.
  const [edits, setEdits] = useState<CommentEdits>(NO_EDITS);
  const [choreEdits, setChoreEdits] = useState<CommentEdits>(NO_EDITS);
  const [sent, setSent] = useState<Outcome | null>(null);

  // The review panel leads to one tool's result, also when this page is already open.
  useEffect(() => {
    const tool = (location.state as { tool?: AiToolId } | null)?.tool;
    if (!tool) return;
    setChosenView(tool);
    setTab('findings');
  }, [location.key]);

  // Everything about this pull request is reachable from the findings, so its rows can leave the panel.
  useEffect(() => {
    if (tab !== 'findings') return;
    const unseen = jobs.filter((job) => itemKey(job.ref) === key && !job.seen && !isActive(job) && job.state !== 'cancelled');
    if (unseen.length > 0) void markSeen(unseen.map((job) => job.id));
  }, [jobs, key, tab]);

  const checks = useMemo(() => checkRuns(workerLogs), [workerLogs]);
  const discussion = useMemo(() => readDiscussion(discussionSummary), [discussionSummary]);
  const findingCount = useMemo(() => {
    if (view === 'compare') return compareFindings(finishedReviews(runs)).length;
    const result = view && runs[view]?.reviewed?.result;
    return result ? allFindings({ result }).length + missingPoints(result).length : null;
  }, [view, runs]);
  const counts: Record<Tab, number | null> = {
    findings: findingCount,
    description: null,
    discussion: discussion.reviews.length + discussion.questions.length,
    checks: checks.length,
  };

  const entries = useMemo(() => roundEntries(round, decided, jobs), [round, decided, jobs]);
  const nextEntry = entries.find((entry) => entry.key !== key);
  const lastDecision = useMemo(
    () =>
      history
        .filter((session) => isSamePullRequest(session, target))
        .reduce<(typeof history)[number] | null>(
          (latest, session) => (latest && latest.reviewedAt >= session.reviewedAt ? latest : session),
          null
        ),
    [history, target]
  );

  const openEntry = ({ ref: { owner, repo, number } }: RoundEntry) =>
    navigate(reviewPath(owner, repo, number), { state: { from: reviewBackPath(location.state) } });

  const run = async (tool: AiToolId) => {
    const request = { ref, title: pullRequest.title, author: pullRequest.author };
    if (!(await queue([request], { tool, first: true }))) return;
    setChosenView(tool);
    setTab('findings');
  };

  const finish = (outcome: Outcome) => {
    finishRound(ref);
    setSent(outcome);
    setDialog(null);
  };

  const submit = async (decision: Decision, { comment, inline }: Submission) => {
    if (!dialog || dialog === 'resolve_locally') return;
    await submitReviewDecision(decision, comment, reviewResult, inline);
    if (dialog.chore) rememberChore(dialog.chore.kind, pullRequest.id);
    else setEdits(NO_EDITS);
    finish(decision);
  };

  const reviewAgain = async () => {
    setDialog(null);
    const tools = view === 'compare' ? finishedReviews(runs).map((review) => review.tool) : view ? [view] : [];
    for (const tool of tools) await run(tool);
  };

  const buildChatContext = () => `
Title: ${pullRequest.title}
Author: ${pullRequest.author}
Description: ${pullRequest.description || 'None'}
AI Summary Findings: ${reviewResult?.summary || 'None'}
High Severity: ${JSON.stringify(reviewResult?.highSeverityFindings || [])}
Medium Severity: ${JSON.stringify(reviewResult?.mediumSeverityFindings || [])}
Low Severity: ${JSON.stringify(reviewResult?.lowSeverityFindings || [])}
Missing from the linked issue: ${JSON.stringify(reviewResult?.missing || [])}
Discussion Summary: ${discussionSummary?.summary || 'None'}
`;

  const chores = choresFor(pullRequest, { total: prCommitCount, unsigned: unsignedCommitCount }, (kind, draft) => {
    setChoreEdits(NO_EDITS);
    setDialog({ decision: 'COMMENT', chore: { kind, draft } });
  });
  const menu: MenuEntry[] = [
    { label: 'Comment', onSelect: () => setDialog({ decision: 'COMMENT' }) },
    ...chores.map(({ label, asked, open }) => ({ label, hint: asked ? 'Asked' : undefined, onSelect: open })),
    { label: 'Open on GitHub', onSelect: () => openOnGitHub(`${target.owner}/${target.repo}`, `/pull/${target.prNumber}`) },
    localPath
      ? { label: 'Open local folder', onSelect: () => void openLocalFolder(target.owner, target.repo) }
      : { label: 'Download a local copy', disabled: copyStep !== null, onSelect: () => void downloadLocalCopy() },
    { label: 'Resolve locally', onSelect: () => setDialog('resolve_locally') },
  ];

  const onTabKey = (event: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = TAB_IDS[(TAB_IDS.indexOf(tab) + step + TAB_IDS.length) % TAB_IDS.length];
    setTab(next);
    tabButtons.current[next]?.focus();
  };

  return (
    <div className="space-y-3">
      <ReviewHeader
        pullRequest={pullRequest}
        lastDecision={lastDecision}
        now={now}
        menu={menu}
        entries={entries}
        currentKey={key}
        onOpen={openEntry}
        onBack={() => navigate(reviewBackPath(location.state))}
        onApprove={() => setDialog({ decision: 'APPROVE' })}
        onRequestChanges={() => setDialog({ decision: 'REQUEST_CHANGES' })}
      />

      <div role="status">
        {sent && (
          <div className="ui-panel flex flex-wrap items-center gap-x-4 gap-y-2 !rounded-3xl px-5 py-2.5 text-zinc-900">
            <span>{SENT[sent]}</span>
            {nextEntry && (
              <button
                type="button"
                onClick={() => openEntry(nextEntry)}
                title={nextEntry.title}
                className="ui-button-primary ml-auto inline-flex min-w-0 items-center gap-2 !px-4 !py-1.5"
              >
                Next review
                <ArrowRight className="h-4 w-4" strokeWidth={1.4} aria-hidden />
              </button>
            )}
          </div>
        )}
        {copyStep !== null && <p className="px-1 text-zinc-700">Downloading a local copy: {copyStep}</p>}
      </div>
      {copyError && (
        <p role="alert" className="select-text break-words px-1 text-rose-700">
          The local copy was not downloaded: {copyError}
        </p>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)_208px] items-start gap-6 xl:grid-cols-[minmax(0,1fr)_264px] xl:gap-8">
        <div className="ui-panel min-w-0 p-5">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div role="tablist" aria-label="Pull request" onKeyDown={onTabKey} className="ui-segmented max-w-full flex-wrap">
              {TAB_IDS.map((id) => (
                <button
                  key={id}
                  ref={(element) => {
                    tabButtons.current[id] = element;
                  }}
                  id={`review-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  aria-controls="review-panel"
                  tabIndex={tab === id ? 0 : -1}
                  onClick={() => setTab(id)}
                >
                  {TABS[id]}
                  {counts[id] !== null && <span className="ml-1.5 tabular-nums text-zinc-600">{counts[id]}</span>}
                </button>
              ))}
            </div>
            {(tab === 'findings' || (tab === 'description' && Object.keys(runs).length === 0)) && (
              <RunReview runs={runs} defaultTool={defaultTool} onRun={run} />
            )}
          </div>
          <div id="review-panel" role="tabpanel" aria-labelledby={`review-tab-${tab}`}>
            {tab === 'findings' && (
              <FindingsTab
                runs={runs}
                view={view}
                onViewChange={setChosenView}
                defaultTool={defaultTool}
                buildChatContext={buildChatContext}
              />
            )}
            {tab === 'description' && (
              <DescriptionTab pullRequest={pullRequest} context={repositoryContext} />
            )}
            {tab === 'discussion' && (
              <DiscussionTab
                summary={discussionSummary}
                discussion={discussion}
                error={stepError(workerLogs, 'DiscussionWorker')}
                now={now}
              />
            )}
            {tab === 'checks' && <ChecksTab checks={checks} logs={workerLogs} error={stepError(workerLogs, 'CIWorker')} />}
          </div>
        </div>
        <SideColumn pullRequest={pullRequest} chores={chores} onShowChecks={() => setTab('checks')} />
      </div>

      {dialog === 'resolve_locally' && (
        <ResolveLocallyDialog review={pullRequest} onResolved={() => finish('RESOLVE_LOCALLY')} onClose={() => setDialog(null)} />
      )}
      {dialog && dialog !== 'resolve_locally' && (
        <DecisionDialog
          author={pullRequest.author}
          itemRef={ref}
          tool={writingTool(view)}
          initial={dialog.decision}
          source={dialog.chore ? null : source}
          request={dialog.chore?.draft}
          hasQuestion={discussion.questions.length > 0}
          edits={dialog.chore ? choreEdits : edits}
          onEdit={(patch) => (dialog.chore ? setChoreEdits : setEdits)((current) => ({ ...current, ...patch }))}
          onSubmit={submit}
          onReviewAgain={() => void reviewAgain()}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
};
