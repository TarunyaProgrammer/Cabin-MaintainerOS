import { describe, expect, it, vi } from 'vitest';
import type { AiToolId, Finding, ReviewJob, ReviewResult } from '@cabin/shared';
import { finishedReviews, resolveView, reviewForDecision, runsFor } from '../src/lib/ai';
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

const ref = { owner: 'O', repo: 'r', number: 1 };
const job = (tool: AiToolId, patch: Partial<ReviewJob> = {}): ReviewJob => ({
  id: tool, ref, title: 't', author: 'a', tool, state: 'ready', headSha: 'abc', outdated: false,
  queuedAt: '2026-01-01T00:00:00Z', startedAt: null, finishedAt: null, result: null, error: null, seen: false, ...patch,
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
  const runs = runsFor(
    [
      job('codex', { result: result(finding('a.ts', 3, 'low', 'minor wording'), finding('b.ts', 1, 'high', 'only here')) }),
      job('claude', { result: result(finding('a.ts', 4, 'high', 'serious wording')) }),
    ],
    { ...ref, owner: 'o' }
  );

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
    expect(reviewForDecision('codex', runs, 'claude')).toBe(runs.codex!.reviewed!.result);
    expect(reviewForDecision('compare', runs, 'claude')).toBe(runs.claude!.reviewed!.result);
    expect(reviewForDecision('compare', runs, 'antigravity')).toBe(runs.codex!.reviewed!.result);
    expect(reviewForDecision('claude', { ...runs, claude: { job: job('claude', { state: 'failed' }), reviewed: null } }, 'claude')).toBeNull();
    expect(reviewForDecision(null, {}, 'claude')).toBeNull();
  });

  it('keeps the earlier result behind a newer run and ignores cancelled ones', () => {
    const old = job('codex', { id: 'old', result: result(finding('a', 1)) });
    const failed = job('codex', { id: 'new', state: 'failed', queuedAt: '2026-01-02T00:00:00Z' });
    const cancelled = job('codex', { id: 'gone', state: 'cancelled', queuedAt: '2026-01-03T00:00:00Z' });
    expect(runsFor([cancelled, failed, old], ref).codex).toEqual({ job: failed, reviewed: old });
    expect(runsFor([cancelled], ref)).toEqual({});
    expect(runsFor([old], { ...ref, number: 2 })).toEqual({});
    expect(finishedReviews(runsFor([old, failed], ref)).map((review) => review.tool)).toEqual(['codex']);
  });
});

it('sends chat questions to the chosen tool and ignores answers to others', async () => {
  let listener!: (event: any) => void;
  let answer!: (text: string) => void;
  const askAssistant = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)));
  vi.stubGlobal('window', {
    electronAPI: {
      askAssistant,
      loadReview: async () => ({ pullRequest: { id: 'o/r/1', repoOwner: 'o', repoName: 'r', prNumber: 1 } }),
      getLocalPath: async () => null,
      onAssistantResponse: (callback: any) => {
        listener = callback;
        return () => {};
      },
    },
  });
  await useCabinStore.getState().fetchAndSetActivePR('o', 'r', 1);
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
