import { CabinDatabase } from '@cabin/database';
import { fetchWorkspace, GitHubService, redactSecrets } from '@cabin/github';
import { WorkspaceOverview } from '@cabin/shared';

const DOCUMENT_KEY = 'workspace';
const THROTTLE_MS = 15 * 60 * 1000;
const EMPTY_OVERVIEW: WorkspaceOverview = {
  viewer: null,
  repositories: [],
  pullHistory: [],
  historyTruncated: false,
  fetchedAt: null,
  warnings: [],
};

export interface WorkspaceDependencies {
  db: Pick<CabinDatabase, 'getDocument' | 'saveDocument'>;
  /** Null when no token is saved. */
  getClient(): Promise<GitHubService['client'] | null>;
  onUpdated(overview: WorkspaceOverview): void;
  /** Replaced in tests. */
  fetch?: typeof fetchWorkspace;
}

export class WorkspaceService {
  private lastRefreshTime = 0;
  private inFlight: Promise<WorkspaceOverview> | null = null;

  constructor(private deps: WorkspaceDependencies) {}

  /** The last good overview, without any network request. */
  async get(): Promise<WorkspaceOverview> {
    return (await this.deps.db.getDocument<WorkspaceOverview>(DOCUMENT_KEY)) ?? EMPTY_OVERVIEW;
  }

  /** Callers that arrive during a refresh share its result. A failed refresh keeps the last overview. */
  refresh(force: boolean = false): Promise<WorkspaceOverview> {
    if (!this.inFlight) {
      if (!force && Date.now() - this.lastRefreshTime < THROTTLE_MS) {
        return this.get();
      }
      this.inFlight = this.run(force).finally(() => {
        this.inFlight = null;
      });
    }
    return this.inFlight;
  }

  /** Background variant: failures are only logged, since the last overview stays usable. */
  async refreshInBackground(): Promise<void> {
    await this.refresh().catch(() => {});
  }

  /** Lets the next refresh run at once, e.g. after the token changed. */
  resetThrottle(): void {
    this.lastRefreshTime = 0;
  }

  private async run(force: boolean): Promise<WorkspaceOverview> {
    const client = await this.deps.getClient();
    if (!client) {
      if (force) throw new Error('No GitHub token is saved. Add one in Settings.');
      return this.get();
    }

    let overview: WorkspaceOverview;
    try {
      overview = await (this.deps.fetch ?? fetchWorkspace)(client, new Date());
      await this.deps.db.saveDocument(DOCUMENT_KEY, overview);
    } catch (err: any) {
      const message = redactSecrets(String(err?.message || err));
      console.error('[Workspace] Refresh failed:', message);
      throw new Error(`Workspace refresh failed: ${message}`);
    }
    this.lastRefreshTime = Date.now();
    console.log(
      `[Workspace] ${overview.repositories.length} repositories, ${overview.pullHistory.length} PRs, ${overview.warnings.length} warnings.`
    );
    this.deps.onUpdated(overview);
    return overview;
  }
}
