import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_JOBS_PER_BATCH as SHARED_LIMIT, type Finding, type ReviewJob, type ReviewResult } from '@cabin/shared';
import { checkRuns } from '../src/lib/checks';
import { readDiscussion } from '../src/lib/discussion';
import * as lib from '../src/lib/review-jobs';
import { useReviewJobsStore } from '../src/review-jobs-store';
import { useCabinStore } from '../src/store';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute)).toISOString();

const findings = (count: number, severity: Finding['severity']) =>
  Array.from({ length: count }, (): Finding => ({ file: 'a', description: 'b', severity }));
const result = (
  problems: number,
  notes = 0,
  recommendation: ReviewResult['estimatedApprovalRecommendation'] = 'approve'
): ReviewResult => ({
  summary: '', missing: [], highSeverityFindings: [],
  mediumSeverityFindings: findings(problems, 'medium'),
  lowSeverityFindings: findings(notes, 'low'),
  filesMentioned: [], suggestions: [], estimatedApprovalRecommendation: recommendation,
});

const job = (number: number, state: ReviewJob['state'], patch: Partial<ReviewJob> = {}): ReviewJob => ({
  id: `job-${number}`, ref: { owner: 'o', repo: 'r', number }, title: `PR ${number}`, author: 'a', tool: 'codex', state,
  headSha: 'abc', outdated: false, queuedAt: at(0), startedAt: null, finishedAt: null,
  result: state === 'ready' ? result(0) : null, error: null, seen: false, ...patch,
});

describe('texts', () => {
  it('counts high and medium findings as problems and low ones as notes', () => {
    const texts = (value: ReviewResult) => [lib.verdictText(value), lib.fullVerdictText(value)];
    expect(texts(result(2, 7))).toEqual(['2 problems found', '2 problems, 7 minor notes']);
    expect(texts(result(1, 1))).toEqual(['1 problem found', '1 problem, 1 minor note']);
    expect(texts(result(1))).toEqual(['1 problem found', '1 problem found']);
    expect(texts(result(0, 7, 'request_changes'))).toEqual(['Minor notes only', 'Minor notes only']);
    expect(lib.problemCount({ ...result(1), highSeverityFindings: findings(1, 'high') })).toBe(2);
  });

  it('counts what is missing from the issue, and names open questions', () => {
    const missing = { ...result(1), missing: ['a test'] };
    expect([lib.verdictText(missing), lib.fullVerdictText(missing)]).toEqual(['1 problem, 1 thing missing', '1 problem, 1 thing missing']);
    expect(lib.verdictText({ ...result(0), missing: ['a', 'b'] })).toBe('2 things missing');
    expect(lib.verdictOf({ ...result(0), missing: ['a'] })).toBe('problems');
    const unsure = { ...result(0, 2) };
    unsure.lowSeverityFindings = unsure.lowSeverityFindings.map((finding) => ({ ...finding, sure: false }));
    expect(lib.verdictText(unsure)).toBe('2 to check');
    expect(lib.fullVerdictText({ ...unsure, missing: ['a'] })).toBe('1 thing missing, 2 to check');
    const { missing: _, ...saved } = result(1);
    expect(lib.verdictText(saved as ReviewResult)).toBe('1 problem found');
  });

  it('treats writing the comment as part of the run', () => {
    const writing = job(1, 'writing');
    expect(lib.isActive(writing)).toBe(true);
    expect(lib.statusText(writing, 0)).toBe('Writing the comment');
    expect(lib.traySummary([writing])).toBe('1 reviewing');
  });

  it('says "looks good" only for an approval without findings', () => {
    expect(lib.verdictText(result(0))).toBe('Looks good');
    for (const other of ['comment', 'request_changes', 'needs_manual_review'] as const) {
      expect(lib.verdictText(result(0, 0, other))).toBe('Needs your judgement');
    }
  });

  it('counts time since the start', () => {
    const now = Date.parse(at(0));
    expect(lib.elapsedText(new Date(now - 42_000).toISOString(), now)).toBe('0:42');
    expect(lib.elapsedText(new Date(now - 3_725_000).toISOString(), now)).toBe('1:02:05');
    expect(lib.elapsedText(new Date(now + 5_000).toISOString(), now)).toBe('0:00');
    expect(lib.elapsedText(null, now)).toBe('0:00');
  });

  it('summarises only what is there', () => {
    const jobs = [job(1, 'ready'), job(2, 'ready'), job(3, 'fetching'), job(4, 'waiting')];
    expect(lib.traySummary(jobs)).toBe('2 ready, 1 reviewing, 1 waiting');
    expect(lib.pillText(jobs)).toBe('2 ready · 2 to go');
    expect(lib.pillText([job(1, 'failed')])).toBe('1 failed');
  });

  it('announces each job once, when it finishes', () => {
    const before = [job(1, 'reviewing'), job(2, 'reviewing'), job(3, 'ready')];
    const after = [job(1, 'ready', { result: result(2) }), job(2, 'failed'), job(3, 'ready')];
    expect(lib.finishedAnnouncement(before, after)).toBe('AI review of #1 is ready: 2 problems found. AI review of #2 failed.');
    expect(lib.finishedAnnouncement(after, after)).toBe('');
  });
});

describe('trayJobs', () => {
  it('orders ready, failed, running, waiting and leaves out seen and cancelled', () => {
    const jobs = [
      job(1, 'waiting'), job(2, 'reviewing'), job(3, 'failed'), job(4, 'cancelled'), job(5, 'ready', { seen: true }),
      job(6, 'ready', { finishedAt: at(9) }), job(7, 'ready', { finishedAt: at(5) }),
    ];
    expect(lib.trayJobs(jobs).map((entry) => entry.ref.number)).toEqual([7, 6, 3, 2, 1]);
  });

  it('shows a repeated review once, but one row for each tool', () => {
    const jobs = [
      job(1, 'waiting', { id: 'new', queuedAt: at(5) }),
      job(1, 'ready', { id: 'old' }),
      job(1, 'ready', { id: 'other', tool: 'claude' }),
    ];
    expect(lib.trayJobs(jobs).map((entry) => entry.id)).toEqual(['other', 'new']);
  });
});

describe('jobs next to an older result', () => {
  const old = job(1, 'ready', { id: 'old' });

  it('shows the older result again when the repeated review was cancelled', () => {
    expect(lib.trayJobs([job(1, 'cancelled', { id: 'new', queuedAt: at(5) }), old]).map((entry) => entry.id)).toEqual(['old']);
    expect(lib.trayJobs([job(1, 'failed', { id: 'new', queuedAt: at(5) }), old]).map((entry) => entry.id)).toEqual(['new']);
  });

  it('marks it outdated by the loaded commit, unless it started after that', () => {
    const started = { ...old, startedAt: at(1) };
    const outdated = (sha: string | null, minute: number) => lib.markOutdated([started], sha, Date.parse(at(minute)))[0].outdated;
    expect(outdated('new', 2)).toBe(true);
    expect(outdated('new', 0)).toBe(false);
    expect(outdated('abc', 2)).toBe(false);
    expect(outdated(null, 2)).toBe(false);
  });
});

describe('list rows', () => {
  it('shows the worst result, or that a review is running', () => {
    const ref = { owner: 'O', repo: 'R', number: 1 };
    const good = job(1, 'ready');
    const bad = job(1, 'ready', { id: 'b', tool: 'claude', result: result(2) });
    expect(lib.rowReview([good], ref, 'abc')).toEqual({ state: 'ready', text: 'AI: looks good', outdated: false });
    expect(lib.rowReview([good, bad], ref, 'def')).toEqual({ state: 'ready', text: 'AI: 2 problems', outdated: true });
    const notes = job(1, 'ready', { id: 'n', tool: 'claude', result: result(0, 9) });
    const unsure = job(1, 'ready', { id: 'u', tool: 'antigravity', result: result(0, 0, 'comment') });
    expect(lib.rowReview([good, notes], ref)).toMatchObject({ text: 'AI: minor notes only' });
    expect(lib.rowReview([good, notes, unsure], ref)).toMatchObject({ text: 'AI: needs your judgement' });
    expect(lib.rowReview([good, job(1, 'waiting', { queuedAt: at(3) })], ref)).toEqual({ state: 'running' });
    expect(lib.rowReview([job(1, 'failed'), job(2, 'ready')], ref)).toBeNull();
  });

  it('skips pull requests this tool has already covered', () => {
    const ref = { owner: 'o', repo: 'r', number: 1 };
    expect(lib.needsReview([job(1, 'ready')], ref, 'codex', 'abc')).toBe(false);
    expect(lib.needsReview([job(1, 'waiting')], ref, 'codex', 'new')).toBe(false);
    expect(lib.needsReview([job(1, 'ready')], ref, 'codex', 'new')).toBe(true);
    expect(lib.needsReview([job(1, 'ready')], ref, 'claude', 'abc')).toBe(true);
    expect(lib.needsReview([job(1, 'failed')], ref, 'codex', 'abc')).toBe(true);
  });

  it('selects ranges in both directions and clears them the same way', () => {
    const keys = ['a', 'b', 'c', 'd'];
    const select = (selected: string[], target: string, anchor: string | null) =>
      [...lib.toggleSelection(keys, new Set(selected), target, anchor)].sort();
    expect(select(['a'], 'c', 'a')).toEqual(['a', 'b', 'c']);
    expect(select(['d'], 'b', 'd')).toEqual(['b', 'c', 'd']);
    expect(select(['a', 'b', 'c'], 'b', 'c')).toEqual(['a']);
    expect(select(['a'], 'c', null)).toEqual(['a', 'c']);
    expect(select(['a'], 'c', 'filtered out')).toEqual(['a', 'c']);
  });

  it('uses the limit of the main process', () => {
    expect(lib.MAX_JOBS_PER_BATCH).toBe(SHARED_LIMIT);
  });
});

describe('page data', () => {
  it('lists failed checks first and drops the "no checks" entry', () => {
    const log = (details: object[]) => [{ workerName: 'CIWorker', status: 'success' as const, durationMs: 1, output: { details } }];
    expect(
      checkRuns(log([
        { type: 'check_run', name: 'b', status: 'completed', conclusion: 'success', url: 'javascript:x' },
        { type: 'check_run', name: 'c', status: 'in_progress', conclusion: 'no conclusion' },
        { type: 'commit_status', name: 'a', status: 'failure', conclusion: 'failure', url: 'https://ci.test/1' },
      ])).map(({ name, state, url }) => [name, state, url])
    ).toEqual([['a', 'failed', 'https://ci.test/1'], ['c', 'running', null], ['b', 'passed', null]]);
    expect(checkRuns(log([{ type: 'commit_status', name: 'No CI', status: 'unknown', conclusion: 'unknown' }]))).toEqual([]);
    expect(checkRuns([])).toEqual([]);
  });

  it('keeps reviews that say something and splits questions', () => {
    const discussion = readDiscussion({
      summary: '', requestedChanges: [], pendingReplies: [], resolvedDiscussions: 0, openConversations: 0,
      questions: ['maria: Why: this?'],
      reviewsList: [{ reviewer: 'a', state: 'COMMENTED' }, { reviewer: 'b', state: 'APPROVED' }],
    });
    expect(discussion.reviews.map((review) => review.reviewer)).toEqual(['b']);
    expect(discussion.questions).toEqual([{ author: 'maria', body: 'Why: this?' }]);
  });
});

describe('review jobs store', () => {
  let update!: (jobs: ReviewJob[]) => void;
  let log!: (event: object) => void;
  const api = {
    getReviewJobs: vi.fn(),
    queueReviews: vi.fn(),
    markReviewJobsSeen: vi.fn(async () => {}),
    onReviewJobsUpdated: (cb: any) => ((update = cb), () => {}),
    onReviewLog: (cb: any) => ((log = cb), () => {}),
    onOpenReviews: () => () => {},
  };
  const store = () => useReviewJobsStore.getState();
  const entries = () => lib.roundEntries(store().round, store().decided, store().jobs).map((entry) => entry.ref.number);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('window', { electronAPI: api });
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    api.getReviewJobs.mockResolvedValue([]);
    useReviewJobsStore.setState({ jobs: [], logs: {}, round: [], decided: [], announcement: '' });
    store().connect();
  });

  it('does not replace an update with the slower first load', async () => {
    let load!: (jobs: ReviewJob[]) => void;
    api.getReviewJobs.mockReturnValueOnce(new Promise((resolve) => (load = resolve)));
    store().connect();
    update([job(1, 'reviewing')]);
    load([]);
    await new Promise((resolve) => setTimeout(resolve));
    expect(store().jobs).toHaveLength(1);
  });

  it('keeps the round in order while results are opened, until a decision', () => {
    update([job(1, 'ready', { finishedAt: at(1) }), job(2, 'reviewing')]);
    update([job(2, 'ready', { finishedAt: at(2) }), job(1, 'ready', { finishedAt: at(1), seen: true })]);
    expect(entries()).toEqual([1, 2]);
    store().finishRound({ owner: 'o', repo: 'r', number: 2 });
    expect(api.markReviewJobsSeen).toHaveBeenCalledWith(['job-2']);
    update(store().jobs);
    expect(entries()).toEqual([1]);
  });

  it('collects the log of the running job and drops it with the job', () => {
    update([job(1, 'reviewing'), job(1, 'reviewing', { id: 'c', tool: 'claude' })]);
    log({ jobId: 'c', chunk: 'o' });
    log({ jobId: 'c', chunk: 'ne' });
    expect(store().logs).toEqual({ c: 'one' });
    update([job(1, 'failed', { id: 'c', tool: 'claude' })]);
    expect(store().logs).toEqual({ c: 'one' });
    update([job(1, 'waiting', { id: 'c', tool: 'claude' })]);
    expect(store().logs).toEqual({});
  });

  it('adds queued jobs without undoing a newer update, and reports a refusal', async () => {
    update([job(1, 'fetching')]);
    api.queueReviews.mockResolvedValueOnce([job(1, 'waiting'), job(2, 'waiting')]);
    const request = { ref: job(1, 'waiting').ref, title: 't', author: 'a' };
    expect(await store().queue([request], { tool: 'codex' })).toBe(true);
    expect(store().jobs.map((entry) => entry.state)).toEqual(['fetching', 'waiting']);
    api.queueReviews.mockRejectedValueOnce(new Error('AI is off'));
    expect(await store().queue([request])).toBe(false);
    expect(useCabinStore.getState().error).toBe('AI is off');
    expect(await store().queue([])).toBe(false);
  });
});
