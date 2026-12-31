import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { PullRequest, ReviewResult, ReviewSession } from '@cabin/shared';
import { CabinDatabase, StoredReviewJob } from '../src/index';

let dir: string;
let dbPath: string;
let db: CabinDatabase;

function pullRequest(prNumber: number, overrides: Partial<PullRequest> = {}): PullRequest {
  return {
    id: `octo/app/${prNumber}`,
    prNumber,
    repositoryId: 'octo/app',
    repoName: 'app',
    repoOwner: 'octo',
    title: `PR ${prNumber}`,
    author: 'contributor',
    requestedDate: '2024-01-01T00:00:00Z',
    labels: ['bug'],
    ciStatus: 'passed',
    mergeConflictStatus: 'passed',
    dcoStatus: 'pending',
    lastUpdated: '2024-01-01T00:00:00Z',
    aiStatus: 'pending',
    reviewStatus: 'pending',
    branchName: 'feature',
    targetBranch: 'main',
    assignees: [],
    ...overrides,
  };
}

function session(id: string, reviewResult: ReviewResult | null): ReviewSession {
  return {
    id,
    prNumber: 1,
    repositoryId: 'octo/unknown-repository',
    repoName: 'unknown-repository',
    repoOwner: 'octo',
    decision: 'resolved_locally',
    reviewedAt: '2024-01-01T00:00:00Z',
    aiSummary: '',
    reviewResult,
    discussionSummary: {
      summary: '',
      requestedChanges: [],
      questions: [],
      pendingReplies: [],
      resolvedDiscussions: 0,
      openConversations: 0,
      reviewsList: [],
    },
    workerLogs: [],
  };
}

const realResult: ReviewResult = {
  summary: 'Unsafe query',
  overallRisk: 'high',
  confidence: 70,
  highSeverityFindings: [{ file: 'a.ts', description: 'injection', severity: 'high' }],
  mediumSeverityFindings: [],
  lowSeverityFindings: [],
  filesMentioned: ['a.ts'],
  suggestions: [],
  estimatedApprovalRecommendation: 'request_changes',
};

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cabin-db-'));
  dbPath = path.join(dir, 'cabin.db');
  db = new CabinDatabase(dbPath);
  await db.initialize();
});

afterEach(async () => {
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('settings', () => {
  it('never writes a plaintext token, even when handed one', async () => {
    expect(await db.getLegacyToken()).toBeNull();
    await db.saveSettings({ theme: 'light', githubToken: 'ghp_plain' } as any);
    expect(await db.getLegacyToken()).toBeNull();
    expect((await db.getSettings()).theme).toBe('light');
  });

  it('leaves omitted settings unchanged', async () => {
    await db.saveSettings({ aiTool: 'codex', aiToolPaths: { codex: '/bin/tool' } });
    await db.saveSettings({ theme: 'light' });
    expect(await db.getSettings()).toMatchObject({ aiTool: 'codex', aiToolPaths: { codex: '/bin/tool' }, theme: 'light' });
    await db.saveSettings({ aiTool: null });
    expect(await db.getSettings()).toMatchObject({ aiTool: null, aiToolPaths: { codex: '/bin/tool' } });
  });

  it('starts with AI off', async () => {
    expect(await db.getSettings()).toMatchObject({ aiTool: null, aiToolPaths: {} });
  });

  it.each([
    ['/opt/agy', { aiTool: 'antigravity', aiToolPaths: { antigravity: '/opt/agy' } }],
    ['agy', { aiTool: 'antigravity', aiToolPaths: {} }],
    ['mock', { aiTool: null, aiToolPaths: {} }],
    ['', { aiTool: null, aiToolPaths: {} }],
  ])('migrates the single AI path "%s" of older versions once', async (legacyPath, expected) => {
    const raw = await open({ filename: dbPath, driver: sqlite3.Database });
    await raw.run("DELETE FROM settings WHERE key IN ('aiTool', 'aiToolPaths')");
    await raw.run("INSERT INTO settings VALUES ('antigravityPath', ?)", legacyPath);
    await db.close();
    await db.initialize();
    expect(await db.getSettings()).toMatchObject(expected);
    expect(await raw.get("SELECT * FROM settings WHERE key = 'antigravityPath'")).toBeUndefined();
    await raw.close();

    await db.saveSettings({ aiTool: 'claude' });
    await db.close();
    await db.initialize();
    expect((await db.getSettings()).aiTool).toBe('claude');
  });

  it('falls back to safe values when stored AI settings are damaged', async () => {
    const raw = await open({ filename: dbPath, driver: sqlite3.Database });
    await raw.run("INSERT OR REPLACE INTO settings VALUES ('aiTool', 'other'), ('aiToolPaths', '{')");
    await raw.close();
    expect(await db.getSettings()).toMatchObject({ aiTool: null, aiToolPaths: {} });
  });
});

describe('review sessions', () => {
  it('round-trips null and real results without a repository row', async () => {
    await db.saveReviewSession(session('none', null));
    await db.saveReviewSession(session('real', realResult));
    const byId = new Map((await db.getReviewSessions()).map((s) => [s.id, s]));
    expect(byId.get('none')).toEqual(session('none', null));
    expect(byId.get('real')!.reviewResult).toEqual(realResult);
  });

  it('reads old and damaged rows', async () => {
    const raw = await open({ filename: dbPath, driver: sqlite3.Database });
    const insert = `INSERT INTO review_sessions VALUES (?, 1, 'octo/app', 'app', 'octo', 'approve', '2023-01-01', '', ?, ?, ?)`;
    await raw.run(insert, 'old', JSON.stringify(realResult), '{"summary":"old"}', '[]');
    await raw.run(insert, 'damaged', '', '{', '');
    await raw.close();

    const byId = new Map((await db.getReviewSessions()).map((s) => [s.id, s]));
    expect(byId.get('old')!.reviewResult).toEqual(realResult);
    expect(byId.get('damaged')).toMatchObject({ reviewResult: null, workerLogs: [] });
    expect(byId.get('damaged')!.discussionSummary.requestedChanges).toEqual([]);
  });
});

describe('cached pull requests', () => {
  it('keeps the local review status across syncs and drops closed PRs', async () => {
    await db.saveCachedPullRequests([pullRequest(1), pullRequest(2)]);
    await db.updateCachedPullRequestStatus('octo/app/1', 'resolved_locally');
    await db.saveCachedPullRequests([pullRequest(1, { title: 'new title' })]);
    const cached = await db.getCachedPullRequests();
    expect(cached).toHaveLength(1);
    expect(cached[0]).toMatchObject({ title: 'new title', reviewStatus: 'resolved_locally' });
  });

  it('restores the previous rows when a write fails midway', async () => {
    await db.saveCachedPullRequests([pullRequest(1)]);
    const broken = pullRequest(3, { title: null as any });
    await expect(db.saveCachedPullRequests([pullRequest(2), broken])).rejects.toThrow(/NOT NULL/);
    expect((await db.getCachedPullRequests()).map((pr) => pr.prNumber)).toEqual([1]);
  });

  it('isolates concurrent calls from an open transaction', async () => {
    await db.saveCachedPullRequests([pullRequest(1)]);
    const [, , during] = await Promise.all([
      db.saveCachedPullRequests([pullRequest(1), pullRequest(2)]),
      db.saveCachedPullRequests([pullRequest(1), pullRequest(2), pullRequest(3)]),
      db.getCachedPullRequests(),
      db.updateCachedPullRequestStatus('octo/app/2', 'approve'),
    ]);
    expect(during).toHaveLength(3);
    expect((await db.getCachedPullRequests()).find((pr) => pr.prNumber === 2)!.reviewStatus).toBe('approve');
  });
});

describe('review jobs', () => {
  const job: StoredReviewJob = {
    id: 'a', position: 2, ref: { owner: 'octo', repo: 'app', number: 1 }, title: 'T', author: 'ann', tool: 'claude',
    state: 'ready', headSha: 'abc', outdated: true, queuedAt: '2024-01-01T00:00:00Z', startedAt: '2024-01-01T00:00:01Z',
    finishedAt: '2024-01-01T00:00:02Z', result: realResult, error: null, seen: true,
  };
  const waiting: StoredReviewJob = {
    ...job, id: 'b', position: -1, state: 'waiting', headSha: null, outdated: false, startedAt: null,
    finishedAt: null, result: null, seen: false,
  };

  it('survive a restart unchanged and in queue order', async () => {
    await db.updateReviewJobs([job, waiting]);
    await db.close();
    await db.initialize();
    expect(await db.getReviewJobs()).toEqual([waiting, job]);
  });

  it('are replaced and removed together, or not at all', async () => {
    await db.updateReviewJobs([job]);
    await expect(db.updateReviewJobs([waiting, { ...job, id: 'c', title: null as any }], ['a'])).rejects.toThrow();
    expect(await db.getReviewJobs()).toEqual([job]);
    await db.updateReviewJobs([waiting], ['a']);
    expect(await db.getReviewJobs()).toEqual([waiting]);
  });
});
