import type { CabinDatabase } from '@cabin/database';
import { fetchActivity, GitHubService, redactSecrets } from '@cabin/github';
import { ActivityStatus, mayNotify, RepoRef, RepoRules } from '@cabin/shared';
import { z } from 'zod';
import type { NotificationService } from './notification-service';

const CURSOR_KEY = 'activity-cursor';
const LAST_USED_KEY = 'last-used';
const THROTTLE_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const CursorsSchema = z.record(z.string(), z.iso.datetime());
const LastUsedSchema = z.object({ at: z.iso.datetime() });
const cursorKey = ({ owner, repo }: RepoRef) => `${owner}/${repo}`.toLowerCase();

export interface ActivityDependencies {
  db: Pick<CabinDatabase, 'getDocument' | 'saveDocument'>;
  /** Null when no token is saved. */
  getClient(): Promise<GitHubService['client'] | null>;
  getRules(): Promise<RepoRules>;
  notifications: Pick<NotificationService, 'addActivity'>;
  onUpdated(status: ActivityStatus): void;
  /** Replaced in tests. */
  fetch?: typeof fetchActivity;
}

/** Turns what happened in the user's repositories since the last read into notifications. */
export class ActivityService {
  private lastRefresh = 0;
  private inFlight: Promise<ActivityStatus> | null = null;
  private status: ActivityStatus = {
    awaySince: new Date(Date.now() - DAY_MS).toISOString(),
    checkedAt: null,
    checking: false,
    error: null,
    warnings: [],
  };

  constructor(private deps: ActivityDependencies) {}

  /** Remembers when Cabin was last used. Call before the first `touch`. */
  async start(): Promise<void> {
    const stored = LastUsedSchema.safeParse(await this.deps.db.getDocument(LAST_USED_KEY));
    if (stored.success) this.status = { ...this.status, awaySince: stored.data.at };
  }

  /** The user is using Cabin right now. This only counts for the next start. */
  async touch(): Promise<void> {
    await this.deps.db
      .saveDocument(LAST_USED_KEY, { at: new Date().toISOString() })
      .catch((err) => console.error('[Activity] The time of use was not saved:', err.message));
  }

  getStatus(): ActivityStatus {
    return this.status;
  }

  /** Lets the next refresh run at once, e.g. after the token changed. */
  resetThrottle(): void {
    this.lastRefresh = 0;
  }

  /** Never rejects: the status carries the error. Callers that arrive during a refresh share it. */
  refresh(force: boolean = false): Promise<ActivityStatus> {
    if (!this.inFlight) {
      if (!force && Date.now() - this.lastRefresh < THROTTLE_MS) return Promise.resolve(this.status);
      this.inFlight = this.run(force).finally(() => {
        this.inFlight = null;
      });
    }
    return this.inFlight;
  }

  private setStatus(change: Partial<ActivityStatus>): ActivityStatus {
    this.status = { ...this.status, ...change };
    this.deps.onUpdated(this.status);
    return this.status;
  }

  private async run(force: boolean): Promise<ActivityStatus> {
    try {
      const client = await this.deps.getClient();
      if (!client) {
        if (force) throw new Error('No GitHub token is saved. Add one in Settings.');
        return this.status;
      }
      this.setStatus({ checking: true });
      const warnings = await this.readAndStore(client);
      this.lastRefresh = Date.now();
      return this.setStatus({ checking: false, checkedAt: new Date().toISOString(), error: null, warnings });
    } catch (err: any) {
      const error = redactSecrets(String(err?.message || err));
      console.error('[Activity] Refresh failed:', error);
      return this.setStatus({ checking: false, error });
    }
  }

  private async readAndStore(client: GitHubService['client']) {
    const rules = await this.deps.getRules();
    const cursors = CursorsSchema.safeParse(await this.deps.db.getDocument(CURSOR_KEY)).data ?? {};
    const { repositories, listed, warnings } = await (this.deps.fetch ?? fetchActivity)(client, {
      now: new Date(),
      isWanted: (repo) => mayNotify(rules, repo),
      cursorOf: (repo) => cursors[cursorKey(repo)],
    });

    // The cursors move only after this succeeded, so a failure is read again instead of lost
    await this.deps.notifications.addActivity(
      repositories.flatMap(({ events }) => events),
      repositories.flatMap(({ answers }) => answers)
    );

    const next = { ...cursors };
    for (const repo of repositories) {
      if (repo.cursor) next[cursorKey(repo)] = repo.cursor;
    }
    // A repository that is chosen again later starts anew, without what happened in between
    for (const repo of listed) {
      if (!mayNotify(rules, repo)) delete next[cursorKey(repo)];
    }
    await this.deps.db.saveDocument(CURSOR_KEY, next);
    return warnings;
  }
}
