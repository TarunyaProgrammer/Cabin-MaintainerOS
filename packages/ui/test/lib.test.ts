import { describe, expect, it } from 'vitest';
import type { PublicSettings, ReviewResult } from '@cabin/shared';
import { countDecisions, sessionDecision } from '../src/lib/decisions';
import { buildReviewDraft } from '../src/lib/draft';
import { errorMessage, isNotFoundError } from '../src/lib/errors';
import { isSamePullRequest, parseReviewParams, reviewPath } from '../src/lib/routes';
import { buildSettingsUpdate } from '../src/lib/settings';

describe('sessionDecision', () => {
  it('recognises old locally resolved rows by id', () => {
    expect(sessionDecision({ id: 'o-r-12-local-1700000000000', decision: 'approve' })).toBe('resolved_locally');
  });

  it('is not confused by "-local-" in a repository name', () => {
    expect(sessionDecision({ id: 'o-my-local-app-12-1700000000000', decision: 'approve' })).toBe('approve');
  });

  it('does not count locally resolved as approved', () => {
    const counts = countDecisions([
      { id: 'o-r-1-1', decision: 'approve' },
      { id: 'o-r-2-local-1', decision: 'approve' },
      { id: 'o-r-3-1', decision: 'resolved_locally' },
      { id: 'o-r-4-1', decision: 'request_changes' },
    ]);
    expect(counts).toMatchObject({ approve: 1, resolved_locally: 2, request_changes: 1, comment: 0 });
  });
});

describe('review routes', () => {
  it('keeps equal PR numbers of different repositories apart', () => {
    expect(reviewPath('o', 'a', 1)).toBe('/review/o/a/1');
    expect(reviewPath('o', 'b', 1)).not.toBe(reviewPath('o', 'a', 1));
  });

  it('rejects invalid numbers', () => {
    for (const prNumber of ['0', '-1', '1x', '1.5', '', undefined]) {
      expect(parseReviewParams({ owner: 'o', repo: 'r', prNumber })).toBeNull();
    }
    expect(parseReviewParams({ owner: 'o', repo: 'r', prNumber: '12' })).toEqual({ owner: 'o', repo: 'r', prNumber: 12 });
  });

  it('compares owner and repository case-insensitively', () => {
    const pr = { repoOwner: 'Own', repoName: 'Repo', prNumber: 1 };
    expect(isSamePullRequest(pr, { owner: 'own', repo: 'repo', prNumber: 1 })).toBe(true);
    expect(isSamePullRequest(pr, { owner: 'own', repo: 'other', prNumber: 1 })).toBe(false);
  });
});

describe('errorMessage', () => {
  it('removes the IPC wrapper', () => {
    const message = errorMessage(new Error("Error invoking remote method 'github:x': HttpError: Not Found - https://docs.test"));
    expect(message).toBe('Not Found - https://docs.test');
    expect(isNotFoundError(message)).toBe(true);
    expect(isNotFoundError('GitHub token not found')).toBe(false);
  });
});

describe('buildSettingsUpdate', () => {
  const current: PublicSettings = {
    hasGithubToken: true,
    secureStorageAvailable: true,
    workspacePath: '/w',
    aiTool: 'antigravity',
    aiToolPaths: { antigravity: '/a' },
    theme: 'dark',
  };

  const form = { githubToken: '', workspacePath: '/w', aiTool: current.aiTool, aiToolPaths: current.aiToolPaths };

  it('leaves out the token unless one was typed', () => {
    expect(buildSettingsUpdate(current, { ...form, githubToken: '  ' })).toEqual({});
    expect(buildSettingsUpdate(current, { ...form, githubToken: ' t ' })).toEqual({ githubToken: 't' });
  });

  it('sends changed AI settings, without blank paths', () => {
    expect(buildSettingsUpdate(current, { ...form, aiTool: null })).toEqual({ aiTool: null });
    expect(buildSettingsUpdate(current, { ...form, aiToolPaths: { antigravity: ' ', codex: ' /c ' } })).toEqual({
      aiToolPaths: { codex: '/c' },
    });
    expect(buildSettingsUpdate(current, { ...form, aiToolPaths: { antigravity: '' } })).toEqual({ aiToolPaths: {} });
  });
});

describe('buildReviewDraft', () => {
  it('opens neutrally and lists serious findings', () => {
    const result: ReviewResult = {
      summary: 'Unsafe query.',
      overallRisk: 'high',
      confidence: 90,
      highSeverityFindings: [{ file: 'a.ts', line: 3, description: 'SQL injection', severity: 'high' }],
      mediumSeverityFindings: [],
      lowSeverityFindings: [],
      filesMentioned: [],
      suggestions: [],
      estimatedApprovalRecommendation: 'request_changes',
    };
    const draft = buildReviewDraft(result);
    expect(draft).not.toMatch(/great work|XD/i);
    expect(draft).toContain('- **a.ts:3**: SQL injection');
  });
});
