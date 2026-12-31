import { open, Database } from 'sqlite';
import sqlite3 from 'sqlite3';
import * as fs from 'fs';
import * as path from 'path';
import {
  AiToolIdSchema,
  AiToolPathsSchema,
  PullRequest,
  Repository,
  ReviewJob,
  ReviewSession,
  Settings,
} from '@cabin/shared';

/** Settings kept as readable rows. The GitHub token is stored separately, as ciphertext. */
export type StoredSettings = Omit<Settings, 'githubToken'>;

export interface StoredReviewJob extends ReviewJob {
  /** Waiting jobs start in ascending order. */
  position: number;
}

const LEGACY_TOKEN_KEY = 'githubToken';
const ENCRYPTED_TOKEN_KEY = 'githubTokenEncrypted';
const LEGACY_AI_PATH_KEY = 'antigravityPath';
// Older versions used these values, and an empty one, for "no tool"
const LEGACY_AI_PLACEHOLDERS = ['', 'mock', 'demo'];

function parseJson<T>(json: string | null, fallback: T): T {
  try {
    return JSON.parse(json || 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

export class CabinDatabase {
  private db: Database<sqlite3.Database, sqlite3.Statement> | null = null;
  private dbPath: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dbPath: string) {
    this.dbPath = dbPath;
  }

  async initialize(): Promise<void> {
    // Ensure directory exists
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    // Open database
    this.db = await open({
      filename: this.dbPath,
      driver: sqlite3.Database,
    });

    // Overwrite deleted content, so removed secrets do not stay in the file.
    // Review history must outlive its repository row, so foreign keys are not enforced.
    await this.db.exec('PRAGMA secure_delete = ON; PRAGMA foreign_keys = OFF;');

    // Create tables
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      -- Last good result of a GitHub sync, or a small settings document, as JSON
      CREATE TABLE IF NOT EXISTS documents (
        key TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS repositories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        owner TEXT NOT NULL,
        local_path TEXT NOT NULL,
        last_synced_at TEXT
      );

      CREATE TABLE IF NOT EXISTS review_sessions (
        id TEXT PRIMARY KEY,
        pr_number INTEGER NOT NULL,
        repository_id TEXT NOT NULL,
        repo_name TEXT NOT NULL,
        repo_owner TEXT NOT NULL,
        decision TEXT NOT NULL,
        reviewed_at TEXT NOT NULL,
        ai_summary TEXT NOT NULL,
        review_result_json TEXT NOT NULL,
        discussion_summary_json TEXT NOT NULL,
        worker_logs_json TEXT NOT NULL,
        FOREIGN KEY(repository_id) REFERENCES repositories(id)
      );

      CREATE TABLE IF NOT EXISTS cached_pull_requests (
        id TEXT PRIMARY KEY,
        pr_number INTEGER NOT NULL,
        repository_id TEXT NOT NULL,
        repo_name TEXT NOT NULL,
        repo_owner TEXT NOT NULL,
        title TEXT NOT NULL,
        author TEXT NOT NULL,
        author_avatar_url TEXT,
        requested_date TEXT NOT NULL,
        labels_json TEXT NOT NULL,
        ci_status TEXT NOT NULL,
        merge_conflict_status TEXT NOT NULL,
        dco_status TEXT NOT NULL,
        last_updated TEXT NOT NULL,
        ai_status TEXT NOT NULL,
        review_status TEXT NOT NULL,
        branch_name TEXT NOT NULL,
        target_branch TEXT NOT NULL,
        description TEXT,
        assignees_json TEXT
      );

      CREATE TABLE IF NOT EXISTS review_jobs (
        id TEXT PRIMARY KEY,
        position INTEGER NOT NULL,
        repo_owner TEXT NOT NULL,
        repo_name TEXT NOT NULL,
        pr_number INTEGER NOT NULL,
        title TEXT NOT NULL,
        author TEXT NOT NULL,
        tool TEXT NOT NULL,
        state TEXT NOT NULL,
        head_sha TEXT,
        outdated INTEGER NOT NULL,
        queued_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        result_json TEXT NOT NULL,
        error TEXT,
        seen INTEGER NOT NULL
      );
    `);

    // Alter table migrations to add new columns if they do not exist
    try {
      await this.db.exec(`ALTER TABLE cached_pull_requests ADD COLUMN description TEXT`);
    } catch {}
    try {
      await this.db.exec(`ALTER TABLE cached_pull_requests ADD COLUMN assignees_json TEXT`);
    } catch {}

    // Seed default settings if empty
    const settingsCount = await this.db.get<{ count: number }>('SELECT COUNT(*) as count FROM settings');
    if (settingsCount && settingsCount.count === 0) {
      await this.saveSettings({
        workspacePath: path.join(process.env.HOME || '', 'Cabin'),
        aiTool: null,
        aiToolPaths: {},
        theme: 'dark',
      });
    }
    await this.migrateLegacyAiPath();
  }

  /** Older versions knew a single AI tool and stored only its path. */
  private async migrateLegacyAiPath(): Promise<void> {
    const saved = await this.getSettingValue(LEGACY_AI_PATH_KEY);
    if (saved === null) return;

    const legacyPath = saved.trim();
    const hadTool = !LEGACY_AI_PLACEHOLDERS.includes(legacyPath.toLowerCase());
    // A bare command name is not a valid path, but detection finds the tool without one
    const paths = AiToolPathsSchema.safeParse({ antigravity: legacyPath });

    await this.transaction(async (db) => {
      const insert = 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)';
      await db.run(insert, 'aiTool', hadTool ? 'antigravity' : '');
      await db.run(insert, 'aiToolPaths', JSON.stringify(hadTool && paths.success ? paths.data : {}));
      await db.run('DELETE FROM settings WHERE key = ?', LEGACY_AI_PATH_KEY);
    });
  }

  private getDb(): Database<sqlite3.Database, sqlite3.Statement> {
    if (!this.db) {
      throw new Error('Database not initialized. Call initialize() first.');
    }
    return this.db;
  }

  /**
   * Runs operations one at a time. All calls share one connection, so without this
   * a concurrent read or write would land inside another call's open transaction.
   */
  private exclusive<T>(operation: (db: Database<sqlite3.Database, sqlite3.Statement>) => Promise<T>): Promise<T> {
    const result = this.queue.then(() => operation(this.getDb()));
    this.queue = result.catch(() => {});
    return result;
  }

  private transaction<T>(operation: (db: Database<sqlite3.Database, sqlite3.Statement>) => Promise<T>): Promise<T> {
    return this.exclusive(async (db) => {
      await db.run('BEGIN IMMEDIATE');
      try {
        const result = await operation(db);
        await db.run('COMMIT');
        return result;
      } catch (err) {
        await db.run('ROLLBACK').catch(() => {});
        throw err;
      }
    });
  }

  async getSettings(): Promise<StoredSettings> {
    const rows = await this.exclusive((db) =>
      db.all<{ key: string; value: string }[]>('SELECT key, value FROM settings')
    );
    const settings = new Map(rows.map((row) => [row.key, row.value]));
    return {
      workspacePath: settings.get('workspacePath') || path.join(process.env.HOME || '', 'Cabin'),
      aiTool: AiToolIdSchema.safeParse(settings.get('aiTool')).data ?? null,
      aiToolPaths: AiToolPathsSchema.safeParse(parseJson(settings.get('aiToolPaths') ?? null, {})).data ?? {},
      theme: settings.get('theme') === 'light' ? 'light' : 'dark',
    };
  }

  async saveSettings(settings: Partial<StoredSettings>): Promise<void> {
    const { workspacePath, aiTool, aiToolPaths, theme } = settings;
    const rows = {
      workspacePath,
      aiTool: aiTool === null ? '' : aiTool,
      aiToolPaths: aiToolPaths && JSON.stringify(aiToolPaths),
      theme,
    };
    await this.transaction(async (db) => {
      for (const [key, value] of Object.entries(rows)) {
        if (value !== undefined) {
          await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', key, value);
        }
      }
    });
  }

  private async getSettingValue(key: string): Promise<string | null> {
    const row = await this.exclusive((db) =>
      db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)
    );
    return row ? row.value : null;
  }

  async getEncryptedToken(): Promise<string | null> {
    return this.getSettingValue(ENCRYPTED_TOKEN_KEY);
  }

  async saveEncryptedToken(ciphertext: string): Promise<void> {
    await this.exclusive((db) =>
      db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ENCRYPTED_TOKEN_KEY, ciphertext)
    );
  }

  async deleteEncryptedToken(): Promise<void> {
    await this.exclusive((db) => db.run('DELETE FROM settings WHERE key = ?', ENCRYPTED_TOKEN_KEY));
  }

  /** Plaintext token written by older versions, or null when there is no such row. */
  async getLegacyToken(): Promise<string | null> {
    return this.getSettingValue(LEGACY_TOKEN_KEY);
  }

  /** Deletes the plaintext token and rebuilds the file, which also clears copies left in free pages. */
  async purgeLegacyToken(): Promise<void> {
    await this.exclusive(async (db) => {
      await db.run('DELETE FROM settings WHERE key = ?', LEGACY_TOKEN_KEY);
      await db.exec('VACUUM');
    });
  }

  /** Null when nothing is stored, or when the stored JSON is unreadable. */
  async getDocument<T>(key: string): Promise<T | null> {
    const row = await this.exclusive((db) => db.get<{ json: string }>('SELECT json FROM documents WHERE key = ?', key));
    if (!row) return null;
    try {
      return JSON.parse(row.json) as T;
    } catch {
      return null;
    }
  }

  async saveDocument(key: string, value: unknown): Promise<void> {
    await this.exclusive((db) =>
      db.run(
        'INSERT OR REPLACE INTO documents (key, json, updated_at) VALUES (?, ?, ?)',
        key,
        JSON.stringify(value),
        new Date().toISOString()
      )
    );
  }

  async getRepositories(): Promise<Repository[]> {
    const rows = await this.exclusive((db) => db.all<{ id: string; name: string; owner: string; local_path: string; last_synced_at: string }[]>(
      'SELECT id, name, owner, local_path as localPath, last_synced_at as lastSyncedAt FROM repositories'
    ));
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      owner: r.owner,
      localPath: (r as any).localPath,
      lastSyncedAt: (r as any).lastSyncedAt || undefined,
    }));
  }

  async saveRepository(repo: Repository): Promise<void> {
    await this.exclusive((db) => db.run(
      'INSERT OR REPLACE INTO repositories (id, name, owner, local_path, last_synced_at) VALUES (?, ?, ?, ?, ?)',
      repo.id,
      repo.name,
      repo.owner,
      repo.localPath,
      repo.lastSyncedAt || null
    ));
  }

  async deleteRepository(id: string): Promise<void> {
    await this.exclusive((db) => db.run('DELETE FROM repositories WHERE id = ?', id));
  }

  async getReviewSessions(): Promise<ReviewSession[]> {
    const rows = await this.exclusive((db) => db.all<any[]>('SELECT * FROM review_sessions ORDER BY reviewed_at DESC'));
    return rows.map(row => ({
      id: row.id,
      prNumber: row.pr_number,
      repositoryId: row.repository_id,
      repoName: row.repo_name,
      repoOwner: row.repo_owner,
      decision: row.decision,
      reviewedAt: row.reviewed_at,
      aiSummary: row.ai_summary,
      reviewResult: parseJson(row.review_result_json, null),
      discussionSummary: parseJson(row.discussion_summary_json, {
        summary: '',
        requestedChanges: [],
        questions: [],
        pendingReplies: [],
        resolvedDiscussions: 0,
        openConversations: 0,
        reviewsList: [],
      }),
      workerLogs: parseJson(row.worker_logs_json, []),
    }));
  }

  async saveReviewSession(session: ReviewSession): Promise<void> {
    await this.exclusive((db) => db.run(
      `INSERT OR REPLACE INTO review_sessions 
      (id, pr_number, repository_id, repo_name, repo_owner, decision, reviewed_at, ai_summary, review_result_json, discussion_summary_json, worker_logs_json) 
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      session.id,
      session.prNumber,
      session.repositoryId,
      session.repoName,
      session.repoOwner,
      session.decision,
      session.reviewedAt,
      session.aiSummary,
      JSON.stringify(session.reviewResult),
      JSON.stringify(session.discussionSummary),
      JSON.stringify(session.workerLogs)
    ));
  }

  async getCachedPullRequests(): Promise<PullRequest[]> {
    const rows = await this.exclusive((db) => db.all<any[]>('SELECT * FROM cached_pull_requests'));
    return rows.map(row => ({
      id: row.id,
      prNumber: row.pr_number,
      repositoryId: row.repository_id,
      repoName: row.repo_name,
      repoOwner: row.repo_owner,
      title: row.title,
      author: row.author,
      authorAvatarUrl: row.author_avatar_url || undefined,
      requestedDate: row.requested_date,
      labels: parseJson(row.labels_json, []),
      ciStatus: row.ci_status,
      mergeConflictStatus: row.merge_conflict_status,
      dcoStatus: row.dco_status,
      lastUpdated: row.last_updated,
      aiStatus: row.ai_status,
      reviewStatus: row.review_status,
      branchName: row.branch_name,
      targetBranch: row.target_branch,
      description: row.description || '',
      assignees: parseJson(row.assignees_json, []),
    }));
  }

  async saveCachedPullRequests(prs: PullRequest[]): Promise<void> {
    await this.transaction(async (db) => {
      // Load currently cached PRs to preserve non-default review_status and ai_status
      const existingRows = await db.all<any[]>('SELECT id, review_status, ai_status FROM cached_pull_requests');
      const existingStatusMap = new Map<string, { reviewStatus: string; aiStatus: string }>();
      for (const row of existingRows) {
        existingStatusMap.set(row.id, {
          reviewStatus: row.review_status,
          aiStatus: row.ai_status,
        });
      }

      await db.run('DELETE FROM cached_pull_requests');

      // Deduplicate pull requests to prevent UNIQUE constraint errors
      const uniquePrs = prs.filter((pr, idx, self) => self.findIndex(p => p.id === pr.id) === idx);

      if (uniquePrs.length === 0) return;

      const stmt = await db.prepare(`
        INSERT INTO cached_pull_requests (
          id, pr_number, repository_id, repo_name, repo_owner, title, author, author_avatar_url, 
          requested_date, labels_json, ci_status, merge_conflict_status, dco_status, last_updated, 
          ai_status, review_status, branch_name, target_branch, description, assignees_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      try {
        for (const pr of uniquePrs) {
          const existing = existingStatusMap.get(pr.id);
          const reviewStatus = existing && existing.reviewStatus !== 'pending' ? existing.reviewStatus : pr.reviewStatus;
          const aiStatus = existing && existing.aiStatus !== 'pending' ? existing.aiStatus : pr.aiStatus;

          await stmt.run(
            pr.id,
            pr.prNumber,
            pr.repositoryId,
            pr.repoName,
            pr.repoOwner,
            pr.title,
            pr.author,
            pr.authorAvatarUrl || null,
            pr.requestedDate,
            JSON.stringify(pr.labels),
            pr.ciStatus,
            pr.mergeConflictStatus,
            pr.dcoStatus,
            pr.lastUpdated,
            aiStatus,
            reviewStatus,
            pr.branchName,
            pr.targetBranch,
            pr.description || null,
            JSON.stringify(pr.assignees || [])
          );
        }
      } finally {
        await stmt.finalize();
      }
    });
  }

  async clearCachedPullRequests(): Promise<void> {
    await this.exclusive((db) => db.run('DELETE FROM cached_pull_requests'));
  }

  async updateCachedPullRequestStatus(id: string, reviewStatus: string): Promise<void> {
    await this.exclusive((db) => db.run('UPDATE cached_pull_requests SET review_status = ? WHERE id = ?', reviewStatus, id));
  }

  async getReviewJobs(): Promise<StoredReviewJob[]> {
    const rows = await this.exclusive((db) => db.all<any[]>('SELECT * FROM review_jobs ORDER BY position'));
    return rows.map((row) => ({
      id: row.id,
      position: row.position,
      ref: { owner: row.repo_owner, repo: row.repo_name, number: row.pr_number },
      title: row.title,
      author: row.author,
      tool: row.tool,
      state: row.state,
      headSha: row.head_sha,
      outdated: row.outdated === 1,
      queuedAt: row.queued_at,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      result: parseJson(row.result_json, null),
      error: row.error,
      seen: row.seen === 1,
    }));
  }

  /** Saves and removes together, so a crash cannot lose an old result before the new one is stored. */
  async updateReviewJobs(save: StoredReviewJob[], removeIds: string[] = []): Promise<void> {
    await this.transaction(async (db) => {
      for (const job of save) {
        await db.run(
          `INSERT OR REPLACE INTO review_jobs
          (id, position, repo_owner, repo_name, pr_number, title, author, tool, state, head_sha, outdated,
           queued_at, started_at, finished_at, result_json, error, seen)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          job.id,
          job.position,
          job.ref.owner,
          job.ref.repo,
          job.ref.number,
          job.title,
          job.author,
          job.tool,
          job.state,
          job.headSha,
          job.outdated ? 1 : 0,
          job.queuedAt,
          job.startedAt,
          job.finishedAt,
          JSON.stringify(job.result),
          job.error,
          job.seen ? 1 : 0
        );
      }
      for (const id of removeIds) await db.run('DELETE FROM review_jobs WHERE id = ?', id);
    });
  }

  async close(): Promise<void> {
    await this.queue;
    if (this.db) {
      await this.db.close();
      this.db = null;
    }
  }
}
