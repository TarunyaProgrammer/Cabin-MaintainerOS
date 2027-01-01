import { CabinDatabase } from '@cabin/database';
import {
  assignAutomatically,
  assignClaim,
  AutoAssignChecks,
  AutoAssignOutcome,
  EMPTY_CONTRIBUTOR_SNAPSHOT,
  fetchContributorData,
  GitHubService,
  unassignClaim,
} from '@cabin/github';
import {
  ActionResult,
  AssignClaim,
  ContributorPolicy,
  ContributorPolicySchema,
  ContributorSnapshot,
  InboxSnapshot,
  ItemRef,
} from '@cabin/shared';
import { KeyedLock } from './keyed-lock';
import type { OpenIssuesReader } from './open-issues';

const THROTTLE_MS = 5 * 60 * 1000;
const SNAPSHOT_KEY = 'contributors';
const POLICY_KEY = 'contributor-policy';

export interface ContributorDependencies {
  db: Pick<CabinDatabase, 'getDocument' | 'saveDocument'>;
  /** Null when no token is saved. */
  getGitHub(): Promise<Pick<GitHubService, 'client'> | null>;
  getInbox(): Promise<InboxSnapshot>;
  onUpdated(snapshot: ContributorSnapshot): void;
  /** Shares one read of the open issues with the issue list. */
  openIssues?: OpenIssuesReader;
  /** Shared with every other path that assigns people, so two of them cannot both pass the limit. */
  assignLock?: KeyedLock;
  /** After an assignment or a policy change, for other data that depends on them. */
  onChanged?(): void;
}

export class ContributorService {
  private lastRefresh = 0;
  private lastGitHub: unknown = null;
  private inFlight: Promise<ContributorSnapshot> | null = null;
  private readonly actions: KeyedLock;

  constructor(private deps: ContributorDependencies) {
    this.actions = deps.assignLock ?? new KeyedLock();
  }

  async getSnapshot(): Promise<ContributorSnapshot> {
    return (await this.deps.db.getDocument<ContributorSnapshot>(SNAPSHOT_KEY)) ?? EMPTY_CONTRIBUTOR_SNAPSHOT;
  }

  async getPolicy(): Promise<ContributorPolicy> {
    const saved = ContributorPolicySchema.safeParse(await this.deps.db.getDocument(POLICY_KEY));
    return saved.success ? saved.data : ContributorPolicySchema.parse({});
  }

  async savePolicy(policy: ContributorPolicy): Promise<void> {
    await this.deps.db.saveDocument(POLICY_KEY, policy);
    this.refreshAfterChange();
    this.deps.onChanged?.();
  }

  /** Callers that arrive during a refresh share its result. A failed refresh leaves the saved data as it was. */
  async refresh(force: boolean = false): Promise<ContributorSnapshot> {
    const requestedAt = Date.now();
    const github = await this.deps.getGitHub();
    if (!github) {
      if (force) throw new Error('No GitHub token is saved. Add one in Settings.');
      return this.getSnapshot();
    }
    if (!this.inFlight) {
      // A new token brings a new client, whose data must not wait for the throttle
      const isFresh = this.lastGitHub === github && Date.now() - this.lastRefresh < THROTTLE_MS;
      if (isFresh && !force) return this.getSnapshot();
      this.inFlight = this.run(github, force ? requestedAt : undefined).finally(() => {
        this.inFlight = null;
      });
    }
    return this.inFlight;
  }

  /** Background variant: failures are only logged, since the last snapshot stays usable. */
  async refreshInBackground(): Promise<void> {
    await this.refresh().catch((err) => console.error('[Contributors]', err.message));
  }

  async assign(input: AssignClaim): Promise<ActionResult> {
    // One at a time per person, so two quick clicks cannot both pass the limit
    return this.act(input.login, async (client) => assignClaim(client, input, await this.getPolicy()));
  }

  /** For the automatic assignment, which makes several in a row. Call `refreshAfterAssigning` once after them. */
  async assignAutomatically(input: AssignClaim, checks: AutoAssignChecks): Promise<AutoAssignOutcome> {
    return this.actions.run(input.login.toLowerCase(), async () => {
      const github = await this.deps.getGitHub();
      if (!github) return { kind: 'not_sent', message: 'No GitHub token is saved.' };
      return assignAutomatically(github.client, input, await this.getPolicy(), checks);
    });
  }

  refreshAfterAssigning(): void {
    this.deps.openIssues?.invalidate();
    this.refreshAfterChange();
    this.deps.onChanged?.();
  }

  async unassign(ref: ItemRef, login: string): Promise<ActionResult> {
    return this.act(login, (client) => unassignClaim(client, ref, login));
  }

  private act(login: string, action: (client: GitHubService['client']) => Promise<ActionResult>): Promise<ActionResult> {
    return this.actions.run(login.toLowerCase(), async () => {
      const github = await this.deps.getGitHub();
      if (!github) throw new Error('No GitHub token is saved. Add one in Settings.');
      const result = await action(github.client);
      if (result.ok) this.refreshAfterAssigning();
      return result;
    });
  }

  /** A refresh that is already running may have read the old state, so this one starts after it. */
  refreshAfterChange(): void {
    this.lastRefresh = 0;
    const running: Promise<unknown> = this.inFlight ?? Promise.resolve();
    void running
      .catch(() => {})
      .then(() => {
        this.lastRefresh = 0;
        return this.refresh(false);
      })
      .catch((err) => console.error('[Contributors] Refresh failed:', err.message));
  }

  /** `freshSince` is set when the user asked for current data. */
  private async run(github: Pick<GitHubService, 'client'>, freshSince?: number): Promise<ContributorSnapshot> {
    const previous = await this.getSnapshot();
    let snapshot: ContributorSnapshot;
    try {
      const { inbox, warning } = await this.readInbox();
      const open = await this.deps.openIssues?.read(github.client, freshSince);
      snapshot = await fetchContributorData(github.client, inbox, await this.getPolicy(), previous, new Date(), open);
      if (warning) snapshot.warnings.push({ repository: '', message: warning });
    } catch (err: any) {
      throw new Error(`Contributor refresh failed: ${err.message}`);
    }
    await this.deps.db.saveDocument(SNAPSHOT_KEY, snapshot);
    this.lastRefresh = Date.now();
    this.lastGitHub = github;
    this.deps.onUpdated(snapshot);
    return snapshot;
  }

  private async readInbox(): Promise<{ inbox: InboxSnapshot; warning: string | null }> {
    try {
      return { inbox: await this.deps.getInbox(), warning: null };
    } catch (err: any) {
      const inbox: InboxSnapshot = { items: [], fetchedAt: null, warnings: [] };
      return { inbox, warning: `Overlaps are older data, because the inbox could not be read: ${err.message}` };
    }
  }
}
