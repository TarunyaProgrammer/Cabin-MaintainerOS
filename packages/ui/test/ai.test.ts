import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiToolId, Finding, ReviewResult } from '@cabin/shared';
import { useAiStore } from '../src/ai-store';
import { finishedReviews, isOutdated, resolveView, reviewForDecision, type AiRun } from '../src/lib/ai';
import { compareFindings } from '../src/lib/compare';
import { buildAgreedDraft, buildDraftForView } from '../src/lib/draft';
import { useCabinStore } from '../src/store';

const finding = (file: string, line?: number, severity: Finding['severity'] = 'high', description = 'x'): Finding => ({
  file,
  severity,
  description,
  ...(line !== undefined && { line }),
});

const result = (...findings: Finding[]): ReviewResult => ({
  summary: 'Summary.',
  overallRisk: 'low',
  confidence: 50,
  highSeverityFindings: findings.filter((f) => f.severity === 'high'),
  mediumSeverityFindings: findings.filter((f) => f.severity === 'medium'),
  lowSeverityFindings: findings.filter((f) => f.severity === 'low'),
  filesMentioned: [],
  suggestions: [],
  estimatedApprovalRecommendation: 'comment',
});

const run = (value: ReviewResult | null, patch: Partial<AiRun> = {}): AiRun => ({
  status: 'done', startedAt: 1000, error: null, logs: '', result: value, resultStartedAt: value && 1000, ...patch,
});

const compare = (reviews: Partial<Record<AiToolId, Finding[]>>) =>
  compareFindings(Object.entries(reviews).map(([tool, f]) => ({ tool: tool as AiToolId, result: result(...f) })));
const outline = (reviews: Parameters<typeof compare>[0]) =>
  compare(reviews).map((f) => `${f.file}:${f.line} ${f.severity} ${f.reports.map((r) => r.tool).join('+')}${f.agreed ? ' agreed' : ''}`);

describe('compareFindings', () => {
  it('matches by file and nearby line, taking the highest severity', () => {
    expect(outline({
      codex: [finding('src/a.ts', 10, 'low'), finding('src/b.ts', 10)],
      claude: [finding('b/src/a.ts', 13), finding('./src/b.ts', 14)],
    })).toEqual([
      'src/a.ts:10 high codex+claude agreed',
      'src/b.ts:10 high codex',
      'src/b.ts:14 high claude',
    ]);
  });

  it('pairs the closest lines and never two findings of one tool', () => {
    expect(outline({ codex: [finding('a', 10), finding('a', 12)], claude: [finding('a', 12)] })).toEqual([
      'a:10 high codex',
      'a:12 high codex+claude agreed',
    ]);
    expect(outline({ codex: [finding('a', 1), finding('a', 1)] })).toEqual(['a:1 high codex', 'a:1 high codex']);
  });

  it('does not chain three tools over a wide range', () => {
    expect(outline({ antigravity: [finding('a', 1)], codex: [finding('a', 4)], claude: [finding('a', 7)] })).toEqual([
      'a:1 high antigravity+codex agreed',
      'a:7 high claude',
    ]);
    expect(outline({ antigravity: [finding('a', 5)], codex: [finding('a', 5)], claude: [finding('a', 6)] })).toEqual([
      'a:5 high antigravity+codex+claude agreed',
    ]);
  });

  it('keeps findings without a line separate and last', () => {
    expect(outline({ codex: [finding('a'), finding('a', 9)], claude: [finding('a')] })).toEqual([
      'a:9 high codex',
      'a:null high codex',
      'a:null high claude',
    ]);
    expect(compare({})).toEqual([]);
  });
});

describe('views and drafts', () => {
  const runs = {
    codex: run(result(finding('a.ts', 3, 'low', 'minor wording'), finding('b.ts', 1, 'high', 'only here'))),
    claude: run(result(finding('a.ts', 4, 'high', 'serious wording'))),
  };

  it('chooses a view that has something to show', () => {
    expect(resolveView('compare', runs, 'claude')).toBe('compare');
    expect(resolveView('compare', { codex: runs.codex }, 'claude')).toBe('codex');
    expect(resolveView(null, runs, 'claude')).toBe('claude');
    expect(resolveView('antigravity', runs, 'antigravity')).toBe('codex');
    expect(resolveView(null, {}, 'claude')).toBeNull();
  });

  it('drafts from the selected tool, or only from agreed findings', () => {
    expect(buildDraftForView('codex', runs)).toContain('only here');
    const agreed = buildDraftForView('compare', runs);
    expect(agreed).toContain('- **a.ts:4**: serious wording');
    expect(agreed).not.toContain('only here');
    expect(agreed).not.toMatch(/codex|claude/i);
    expect(buildAgreedDraft([])).toBe('');
    expect(buildDraftForView(null, {})).toBe('');
  });

  it('stores a real review with a decision, or none', () => {
    expect(reviewForDecision('codex', runs, 'claude')).toBe(runs.codex.result);
    expect(reviewForDecision('compare', runs, 'claude')).toBe(runs.claude.result);
    expect(reviewForDecision('compare', runs, 'antigravity')).toBe(runs.codex.result);
    expect(reviewForDecision('claude', { ...runs, claude: run(null) }, 'claude')).toBeNull();
    expect(reviewForDecision(null, {}, 'claude')).toBeNull();
  });

  it('flags results older than the pull request', () => {
    expect(isOutdated(runs.codex, { lastUpdated: new Date(2000).toISOString() })).toBe(true);
    expect(isOutdated(runs.codex, { lastUpdated: new Date(500).toISOString() })).toBe(false);
  });
});

describe('AI store', () => {
  const pr = { repoOwner: 'o', repoName: 'r', prNumber: 1, targetBranch: 'main' };
  const listeners = new Set<(event: any) => void>();
  const pending = new Map<string, { resolve: (r: ReviewResult) => void; reject: (e: Error) => void }>();
  const api = {
    runAIReview: vi.fn((_o, _r, _n, _b, tool: string) =>
      new Promise<ReviewResult>((resolve, reject) => void pending.set(tool, { resolve, reject }))
    ),
    cancelAIReview: vi.fn(async (_o, _r, _n, tool: string) => pending.get(tool)!.reject(new Error('Codex was cancelled.'))),
    playBeep: vi.fn(async () => {}),
    onReviewLog: (callback: (event: any) => void) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  };
  const runs = () => useAiStore.getState().runs['o/r/1'];
  const emit = (event: object) => listeners.forEach((listener) => listener({ owner: 'o', repo: 'r', prNumber: 1, ...event }));

  beforeEach(() => {
    vi.clearAllMocks();
    pending.clear();
    vi.stubGlobal('window', { electronAPI: api });
    useAiStore.setState({ runs: {} });
  });

  it('keeps logs and results of parallel runs apart', async () => {
    const { runReview } = useAiStore.getState();
    const both = [runReview(pr, 'codex'), runReview(pr, 'claude')];
    emit({ tool: 'codex', chunk: 'one' });
    emit({ tool: 'claude', chunk: 'two' });
    emit({ tool: 'codex', prNumber: 2, chunk: 'other PR' });
    await runReview(pr, 'codex');
    expect(api.runAIReview).toHaveBeenCalledTimes(2);
    expect([runs().codex?.logs, runs().claude?.logs]).toEqual(['one', 'two']);

    pending.get('codex')!.resolve(result(finding('a', 1)));
    pending.get('claude')!.reject(new Error('not signed in'));
    await Promise.all(both);
    expect(runs()).toMatchObject({ codex: { status: 'done' }, claude: { status: 'failed', error: 'not signed in' } });
    expect(finishedReviews(runs()).map((r) => r.tool)).toEqual(['codex']);
    expect(listeners.size).toBe(0);
  });

  it('keeps the earlier result when a repeated run is cancelled', async () => {
    const { runReview, cancelReview } = useAiStore.getState();
    const first = runReview(pr, 'codex');
    pending.get('codex')!.resolve(result());
    await first;
    await cancelReview(pr, 'codex');
    expect(api.cancelAIReview).not.toHaveBeenCalled();

    const second = runReview(pr, 'codex');
    await cancelReview(pr, 'codex');
    await second;
    expect(runs().codex).toMatchObject({ status: 'cancelled', error: null, result: { summary: 'Summary.' } });
  });
});

it('sends chat questions to the chosen tool and ignores answers to others', async () => {
  let listener!: (event: any) => void;
  let answer!: (text: string) => void;
  const askAssistant = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)));
  vi.stubGlobal('window', {
    electronAPI: {
      askAssistant,
      fetchPRDetails: async () => ({ id: 'o/r/1', repoOwner: 'o', repoName: 'r', prNumber: 1 }),
      onAssistantResponse: (callback: any) => {
        listener = callback;
        return () => {};
      },
    },
  });
  await useCabinStore.getState().fetchAndSetActivePR('o', 'r', 1);
  useCabinStore.setState((s) => ({ activeReview: { ...s.activeReview, localPath: '/r' } }));
  const active = () => useCabinStore.getState().activeReview;

  const sent = useCabinStore.getState().sendChatMessage('Why?', 'ctx', 'claude');
  listener({ owner: 'o', repo: 'r', prNumber: 1, tool: 'codex', chunk: 'wrong' });
  listener({ owner: 'o', repo: 'r', prNumber: 1, tool: 'claude', chunk: 'right' });
  expect(active().chatStreamingResponse).toBe('right');
  answer('Because.');
  await sent;
  expect(askAssistant).toHaveBeenCalledWith('o', 'r', 1, 'Why?', 'ctx', 'claude');
  expect(active().chatMessages.at(-1)).toMatchObject({ role: 'assistant', tool: 'claude', content: 'Because.' });
});
