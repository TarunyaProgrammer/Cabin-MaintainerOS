import { CabinDatabase } from '@cabin/database';
import { GitHubService } from '@cabin/github';
import { PullRequest } from '@cabin/shared';

const THROTTLE_MS = 2 * 60 * 1000;

export interface SyncDependencies {
  db: Pick<CabinDatabase, 'getCachedPullRequests' | 'saveCachedPullRequests'>;
  /** Null when no token is saved. */
  getGitHub(): Promise<Pick<GitHubService, 'fetchAssignedReviews'> | null>;
  onUpdated(prs: PullRequest[]): void;
  onError(message: string): void;
}

export class SyncService {
  private lastSyncTime = 0;
  private inFlight: Promise<PullRequest[]> | null = null;

  constructor(private deps: SyncDependencies) {}

  /** Callers that arrive during a sync share its result. A failed sync leaves the cache as it was. */
  sync(force: boolean = false): Promise<PullRequest[]> {
    if (!this.inFlight) {
      if (!force && Date.now() - this.lastSyncTime < THROTTLE_MS) {
        return this.deps.db.getCachedPullRequests();
      }
      this.inFlight = this.run(force).finally(() => {
        this.inFlight = null;
      });
    }
    return this.inFlight;
  }

  /** Background variant: failures are reported to the UI instead of thrown. */
  async syncInBackground(): Promise<void> {
    try {
      await this.sync(false);
    } catch (err: any) {
      this.deps.onError(err.message);
    }
  }

  /** Lets the next sync run at once, e.g. after the token changed. */
  resetThrottle(): void {
    this.lastSyncTime = 0;
  }

  private async run(force: boolean): Promise<PullRequest[]> {
    const { db } = this.deps;
    const github = await this.deps.getGitHub();
    if (!github) {
      if (force) throw new Error('No GitHub token is saved. Add one in Settings.');
      return db.getCachedPullRequests();
    }

    try {
      await db.saveCachedPullRequests(await github.fetchAssignedReviews());
    } catch (err: any) {
      console.error('[Sync] Failed:', err.message);
      throw new Error(`GitHub sync failed: ${err.message}`);
    }
    this.lastSyncTime = Date.now();

    // Read back, since saving restores the local review status of each PR
    const prs = await db.getCachedPullRequests();
    console.log(`[Sync] Synced ${prs.length} PRs.`);
    this.deps.onUpdated(prs);
    return prs;
  }
}
