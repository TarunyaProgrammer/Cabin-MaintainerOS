import { CabinDatabase } from '@cabin/database';
import { fetchInbox, GitHubService, redactSecrets } from '@cabin/github';
import { InboxSnapshot } from '@cabin/shared';

const DOCUMENT_KEY = 'inbox';
const THROTTLE_MS = 2 * 60 * 1000;
const EMPTY_SNAPSHOT: InboxSnapshot = { items: [], fetchedAt: null, warnings: [] };

export interface InboxDependencies {
  db: Pick<CabinDatabase, 'getDocument' | 'saveDocument'>;
  /** Null when no token is saved. */
  getClient(): Promise<GitHubService['client'] | null>;
  onUpdated(snapshot: InboxSnapshot): void;
  /** Replaced in tests. */
  fetch?: typeof fetchInbox;
}

export class InboxService {
  private lastRefreshTime = 0;
  private inFlight: Promise<InboxSnapshot> | null = null;
  private followUp: Promise<void> | null = null;

  constructor(private deps: InboxDependencies) {}

  /** The last good snapshot, without any network request. */
  async get(): Promise<InboxSnapshot> {
    return (await this.deps.db.getDocument<InboxSnapshot>(DOCUMENT_KEY)) ?? EMPTY_SNAPSHOT;
  }

  /** Callers that arrive during a refresh share its result. A failed refresh keeps the last snapshot. */
  refresh(force: boolean = false): Promise<InboxSnapshot> {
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

  /** Background variant: failures are only logged, since the last snapshot stays usable. */
  async refreshInBackground(force: boolean = false): Promise<void> {
    await this.refresh(force).catch(() => {});
  }

  /** A refresh that is already running may have read the state from before the action, so it runs once more. */
  refreshAfterAction(): Promise<void> {
    if (!this.followUp) {
      this.followUp = (async () => {
        await this.inFlight?.catch(() => {});
        this.followUp = null;
        await this.refreshInBackground(true);
      })();
    }
    return this.followUp;
  }

  /** Lets the next refresh run at once, e.g. after the token changed. */
  resetThrottle(): void {
    this.lastRefreshTime = 0;
  }

  private async run(force: boolean): Promise<InboxSnapshot> {
    const client = await this.deps.getClient();
    if (!client) {
      if (force) throw new Error('No GitHub token is saved. Add one in Settings.');
      return this.get();
    }

    let snapshot: InboxSnapshot;
    try {
      snapshot = await (this.deps.fetch ?? fetchInbox)(client);
      await this.deps.db.saveDocument(DOCUMENT_KEY, snapshot);
    } catch (err: any) {
      const message = redactSecrets(String(err?.message || err));
      console.error('[Inbox] Refresh failed:', message);
      throw new Error(`Inbox refresh failed: ${message}`);
    }
    this.lastRefreshTime = Date.now();
    console.log(`[Inbox] ${snapshot.items.length} open PRs, ${snapshot.warnings.length} warnings.`);
    this.deps.onUpdated(snapshot);
    return snapshot;
  }
}
