import { CabinDatabase } from '@cabin/database';
import {
  applyIssueChange,
  applyIssueChanges,
  createIssue,
  fetchIssueDetail,
  fetchIssueOptions,
  fetchIssues,
  GitHubService,
  redactSecrets,
} from '@cabin/github';
import {
  ActionResult,
  ContributorPolicy,
  IssueChange,
  IssueDetail,
  IssueOptions,
  IssueSnapshot,
  ItemRef,
  NewIssue,
} from '@cabin/shared';
import { InFlight } from './in-flight';
import { KeyedLock } from './keyed-lock';
import { OpenIssuesReader } from './open-issues';

const DOCUMENT_KEY = 'issues';
const THROTTLE_MS = 5 * 60 * 1000;
const OPTIONS_TTL_MS = 10 * 60 * 1000;
const EMPTY_SNAPSHOT: IssueSnapshot = { items: [], fetchedAt: null, warnings: [] };

type Client = GitHubService['client'];

export interface CreatedIssue {
  ok: boolean;
  message: string;
  ref: ItemRef | null;
  url: string | null;
}

export interface IssueDependencies {
  db: Pick<CabinDatabase, 'getDocument' | 'saveDocument'>;
  /** Null when no token is saved. The same client is returned until the token changes. */
  getClient(): Promise<Client | null>;
  getPolicy(): Promise<ContributorPolicy>;
  openIssues: OpenIssuesReader;
  /** Shared with every other path that assigns people, so two of them cannot both pass the limit. */
  assignLock: KeyedLock;
  onUpdated(snapshot: IssueSnapshot): void;
  /** After a change on GitHub, for other data that is derived from issues. */
  onChanged(): void;
}

export class IssueService {
  private lastRefresh = 0;
  private lastClient: Client | null = null;
  private inFlight: Promise<IssueSnapshot> | null = null;
  private followUp: Promise<void> | null = null;
  private options = new Map<string, { client: Client; readAt: number; result: Promise<IssueOptions> }>();
  private writes = new InFlight();

  constructor(private deps: IssueDependencies) {}

  /** The last good snapshot, without any network request. */
  async get(): Promise<IssueSnapshot> {
    return (await this.deps.db.getDocument<IssueSnapshot>(DOCUMENT_KEY)) ?? EMPTY_SNAPSHOT;
  }

  /** Callers that arrive during a refresh share its result. A failed refresh keeps the last snapshot. */
  async refresh(force: boolean = false): Promise<IssueSnapshot> {
    const requestedAt = Date.now();
    const client = await this.deps.getClient();
    if (!client) {
      if (force) throw new Error('No GitHub token is saved. Add one in Settings.');
      return this.get();
    }
    if (!this.inFlight) {
      // A new token brings a new client, whose data must not wait for the throttle
      const isFresh = this.lastClient === client && Date.now() - this.lastRefresh < THROTTLE_MS;
      if (isFresh && !force) return this.get();
      this.inFlight = this.run(client, force ? requestedAt : undefined).finally(() => {
        this.inFlight = null;
      });
    }
    return this.inFlight;
  }

  /** Background variant: failures are only logged, since the last snapshot stays usable. */
  async refreshInBackground(force: boolean = false): Promise<void> {
    await this.refresh(force).catch((err) => console.error('[Issues]', err.message));
  }

  /** A refresh that is already running may have read the state from before the action, so it runs once more. */
  refreshAfterAction(): Promise<void> {
    if (!this.followUp) {
      this.followUp = (async () => {
        await this.inFlight?.catch(() => {});
        this.followUp = null;
        this.lastRefresh = 0;
        await this.refreshInBackground();
      })();
    }
    return this.followUp;
  }

  async getDetail(ref: ItemRef): Promise<IssueDetail> {
    return fetchIssueDetail(await this.requireClient(), ref, await this.deps.getPolicy(), new Date());
  }

  async getOptions(owner: string, repo: string): Promise<IssueOptions> {
    const client = await this.requireClient();
    const key = `${owner}/${repo}`.toLowerCase();
    const cached = this.options.get(key);
    if (cached?.client === client && Date.now() - cached.readAt < OPTIONS_TTL_MS) return cached.result;
    const entry = { client, readAt: Date.now(), result: fetchIssueOptions(client, { owner, repo }) };
    this.options.set(key, entry);
    entry.result.catch(() => {
      if (this.options.get(key) === entry) this.options.delete(key);
    });
    return entry.result;
  }

  /** The same change sent twice at once, e.g. by a double click, is made once. */
  change(refs: ItemRef[], change: IssueChange): Promise<ActionResult[]> {
    return this.writes.share(['change', refs, change], () =>
      this.write(async (client) => {
        const policy = await this.deps.getPolicy();
        const apply = async () =>
          refs.length === 1
            ? [await applyIssueChange(client, refs[0], change, policy)]
            : applyIssueChanges(client, refs, change, policy);
        return change.type === 'assign' ? this.deps.assignLock.run(change.login.toLowerCase(), apply) : apply();
      })
    );
  }

  /** The same issue sent twice at once is created once. */
  create(input: NewIssue): Promise<CreatedIssue> {
    return this.writes.share(['create', input], () =>
      this.write(async (client) => {
        const { result, ref, url } = await createIssue(client, input);
        return { ...result, ref, url };
      })
    );
  }

  /** Refreshes afterwards even when it failed: a refusal usually means that the list is out of date. */
  private async write<T>(action: (client: Client) => Promise<T>): Promise<T> {
    const client = await this.requireClient();
    try {
      return await action(client);
    } finally {
      this.deps.openIssues.invalidate();
      void this.refreshAfterAction();
      this.deps.onChanged();
    }
  }

  private async requireClient(): Promise<Client> {
    const client = await this.deps.getClient();
    if (!client) throw new Error('No GitHub token is saved. Add one in Settings.');
    return client;
  }

  private async run(client: Client, freshSince?: number): Promise<IssueSnapshot> {
    let snapshot: IssueSnapshot;
    try {
      const open = await this.deps.openIssues.read(client, freshSince);
      snapshot = await fetchIssues(client, await this.deps.getPolicy(), await this.get(), new Date(), open);
      await this.deps.db.saveDocument(DOCUMENT_KEY, snapshot);
    } catch (err: any) {
      throw new Error(`Issue refresh failed: ${redactSecrets(String(err?.message || err))}`);
    }
    this.lastRefresh = Date.now();
    this.lastClient = client;
    console.log(`[Issues] ${snapshot.items.length} open issues, ${snapshot.warnings.length} warnings.`);
    this.deps.onUpdated(snapshot);
    return snapshot;
  }
}
