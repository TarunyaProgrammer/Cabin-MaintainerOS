import { describe, expect, it } from 'vitest';
import { MAX_INLINE_COMMENTS as SHARED_LIMIT, type AiToolId, type Finding, type ReviewJob, type ReviewResult } from '@cabin/shared';
import { runsFor } from '../src/lib/ai';
import { conflictsDraft, mention, saysSomething, signOffDraft } from '../src/lib/draft';
import * as lib from '../src/lib/review-comment';
import { applyProposal, cleanStyle, sameStyle } from '../src/lib/writing-style';

const finding = (patch: Partial<Finding> = {}): Finding => ({
  file: 'src/a.ts', line: 3, description: 'The goal can be undefined. It crashes.', severity: 'high',
  quote: 'goal.status', comment: 'this crashes without a goal', inDiff: true, sure: true, ...patch,
});
const old = (patch: Partial<Finding> = {}): Finding => ({
  file: 'src/a.ts', line: 3, description: 'The goal can be undefined. It crashes.', severity: 'high', ...patch,
});
const comments = { approve: '@maria nice', request_changes: '@maria please fix', comment: '@maria a note' };
const result = (findings: Finding[], patch: Partial<ReviewResult> = {}): ReviewResult => ({
  summary: 'Long summary.', filesMentioned: [], suggestions: [], missing: [], estimatedApprovalRecommendation: 'comment',
  highSeverityFindings: findings.filter((f) => f.severity === 'high'),
  mediumSeverityFindings: findings.filter((f) => f.severity === 'medium'),
  lowSeverityFindings: findings.filter((f) => f.severity === 'low'),
  ...patch,
});
const ref = { owner: 'o', repo: 'r', number: 1 };
const job = (tool: AiToolId, value: ReviewResult, patch: Partial<ReviewJob> = {}): ReviewJob => ({
  id: tool, ref, title: 't', author: 'maria', tool, state: 'ready', headSha: 'abc', outdated: false,
  queuedAt: '2026-01-01T00:00:00Z', startedAt: null, finishedAt: null, result: value, error: null, seen: false, ...patch,
});
const source = (value: ReviewResult) => lib.commentSource('codex', runsFor([job('codex', value)], ref));
const body = (decision: lib.Decision, value: ReviewResult | null, author = 'maria') => {
  const from = value && source(value);
  return lib.suggestedBody(decision, author, from, lib.chosenPoints(lib.pointsOf(from), lib.NO_EDITS));
};

describe('mentions', () => {
  it('uses the exact login and never addresses bots or deleted accounts', () => {
    expect(mention('A2-37')).toBe('@A2-37 ');
    for (const login of ['dependabot[bot]', 'ghost', 'unknown', '']) expect(mention(login)).toBe('');
    expect(body('APPROVE', null, 'renovate[bot]')).toBe('Looks good, thanks.');
    expect(conflictsDraft('renovate[bot]', 'main')).toMatch(/^This conflicts with `main`/);
  });

  it('knows a text that is only a mention', () => {
    expect([saysSomething('@maria '), saysSomething(' @maria,'), saysSomething('@maria ok'), saysSomething('ok')]).toEqual([false, false, true, true]);
  });
});

describe('requests to the author', () => {
  it('names the real number of commits', () => {
    const draft = signOffDraft('maria', { total: 3, unsigned: 1 });
    expect(draft).toContain('@maria 1 of your 3 commits is not signed off yet.');
    expect(draft).toContain('git rebase --signoff HEAD~3\ngit push --force-with-lease');
    expect(signOffDraft('maria', { total: 1, unsigned: 1 })).toContain('@maria your commit is not');
    expect(signOffDraft('maria', { total: 2, unsigned: 2 })).toContain('your 2 commits are not');
  });

  it('explains the number when it is unknown', () => {
    expect(signOffDraft('maria', { total: null, unsigned: null })).toMatch(/HEAD~N[\s\S]*N is the number of your commits/);
  });

  it('names the target branch', () => {
    expect(conflictsDraft('maria', 'develop')).toBe(
      '@maria this conflicts with `develop` now. Can you rebase on the latest `develop` and push again?'
    );
  });
});

describe('suggestedBody', () => {
  it('uses the comment written for the decision', () => {
    const value = result([finding()], { comments });
    expect(body('APPROVE', value)).toBe('@maria nice');
    expect(body('REQUEST_CHANGES', value)).toBe('@maria please fix');
    expect(body('COMMENT', value)).toBe('@maria a note');
  });

  it('starts with just the mention when there is no review', () => {
    expect(body('REQUEST_CHANGES', null)).toBe('@maria ');
    expect(body('APPROVE', null)).toBe('@maria looks good, thanks.');
  });

  it('puts the serious points of an older review into two sentences, never its summary', () => {
    const value = result([old(), old({ file: 'b.ts', line: undefined, description: 'No test, e.g. for null' }), old({ file: 'c.ts', severity: 'medium' }), old({ file: 'd.ts', severity: 'low' })]);
    expect(body('REQUEST_CHANGES', value)).toBe(
      '@maria in `src/a.ts:3`: The goal can be undefined. Also in `b.ts`: No test, e.g. for null.'
    );
    expect(lib.leftOut(source(value))).toBe(1);
    expect(lib.pointsOf(source(value))).toEqual([]);
  });
});

describe('points', () => {
  const value = result([finding(), finding({ line: 9, severity: 'medium', inDiff: false }), finding({ line: 20, severity: 'low', sure: false }), finding({ line: undefined, comment: 'add a test' })], { comments });
  const points = lib.pointsOf(source(value));

  it('selects high and medium ones and keeps what the user changed', () => {
    expect(points.map((point) => [point.line, point.onLine, lib.isSelected(point, lib.NO_EDITS)])).toEqual([
      [3, true, true], [null, false, true], [9, false, true], [20, true, false],
    ]);
    const edits = { body: null, texts: { [points[0].id]: ' mine ', [points[2].id]: ' ' }, selected: { [points[1].id]: false, [points[3].id]: true } };
    expect(lib.chosenPoints(points, edits).map((point) => [point.line, point.text])).toEqual([[3, 'mine'], [20, 'this crashes without a goal']]);
  });

  it('gives equal findings their own checkbox', () => {
    expect(new Set(lib.pointsOf(source(result([finding(), finding()]))).map((point) => point.id)).size).toBe(2);
  });

  it('sends every point with a line and writes the others into the text', () => {
    const chosen = lib.chosenPoints(points, lib.NO_EDITS);
    expect(lib.toSubmission('@maria hi ', chosen, 'abc')).toEqual({
      comment: '@maria hi\n\n- `src/a.ts`: add a test',
      inline: {
        comments: [
          { path: 'src/a.ts', line: 3, body: 'this crashes without a goal' },
          { path: 'src/a.ts', line: 9, body: 'this crashes without a goal' },
        ],
        headSha: 'abc',
      },
    });
    expect(lib.fullBody('@maria hi', chosen)).toBe(
      '@maria hi\n\n- `src/a.ts`: add a test\n\n- `src/a.ts:9`: this crashes without a goal'
    );
    expect(lib.toSubmission('hi', [], 'abc')).toEqual({ comment: 'hi' });
    expect(lib.toSubmission('hi', chosen.slice(0, 1), null)).toEqual({ comment: 'hi\n\n- `src/a.ts:3`: this crashes without a goal' });
  });

  it('refuses to send nothing or too much', () => {
    expect(lib.submitProblem('APPROVE', '', [])).toBeNull();
    expect(lib.submitProblem('REQUEST_CHANGES', '@maria ', [])).not.toBeNull();
    expect(lib.submitProblem('REQUEST_CHANGES', '@maria ', points.slice(0, 1))).toBeNull();
    expect(lib.submitProblem('COMMENT', 'x', Array(SHARED_LIMIT + 1).fill(points[0]))).toContain('30');
    expect(lib.MAX_INLINE_COMMENTS).toBe(SHARED_LIMIT);
  });
});

describe('comparison', () => {
  const one = result([finding({ severity: 'medium', comment: 'from codex' }), finding({ line: 50, comment: 'only here' })], { comments });
  const two = result([finding({ line: 4, comment: 'from the other' })], { comments });

  it('offers agreed findings in the words of the most serious report', () => {
    const from = lib.commentSource('compare', runsFor([job('codex', one), job('claude', two)], ref));
    expect(from).toMatchObject({ comments: null, headSha: 'abc', outdated: false });
    expect(lib.pointsOf(from).map((point) => point.text)).toEqual(['from the other']);
  });

  it('takes the commit of the outdated review, so its lines are refused', () => {
    const runs = runsFor([job('codex', one), job('claude', two, { headSha: 'older', outdated: true })], ref);
    expect(lib.commentSource('compare', runs)).toMatchObject({ headSha: 'older', outdated: true });
    expect(lib.commentSource(null, {})).toBeNull();
  });
});

it('recognises a refusal because of new commits', () => {
  expect(lib.isOutdatedError('Not sent: this pull request received new commits after the review, so the line comments may no longer fit.')).toBe(true);
  expect(lib.isOutdatedError('Validation Failed')).toBe(false);
});

describe('writing style', () => {
  it('keeps the wishes of the user and replaces the examples', () => {
    const current = { instructions: 'short', examples: ['a'] };
    expect(applyProposal(current, { instructions: 'long', examples: ['b'] })).toEqual({ instructions: 'short', examples: ['b'] });
    expect(applyProposal({ ...current, instructions: ' ' }, { instructions: 'long', examples: [] }).instructions).toBe('long');
  });

  it('drops emptied examples and notices changes', () => {
    expect(cleanStyle({ instructions: ' x ', examples: [' a ', ' '] })).toEqual({ instructions: 'x', examples: ['a'] });
    expect(sameStyle({ instructions: '', examples: ['a'] }, { instructions: '', examples: ['b'] })).toBe(false);
    expect(sameStyle({ instructions: '', examples: ['a'] }, { instructions: '', examples: ['a'] })).toBe(true);
  });
});
