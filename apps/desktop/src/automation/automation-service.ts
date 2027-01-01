import type { CabinDatabase } from '@cabin/database';
import { redactSecrets } from '@cabin/github';
import type {
  AutomationProposal,
  AutomationRule,
  ContributorSnapshot,
  InboxSnapshot,
  ItemRef,
  SavedReply,
} from '@cabin/shared';
import { KeyedLock } from '../keyed-lock';
import { DEFAULT_REPLIES, DEFAULT_RULES, replaceOldDefaults } from './defaults';
import { evaluateRules, findRepliesError, findRulesError, sameName, StoredProposal } from './engine';
import { executeProposal, GitHubClient } from './executor';

const RULES_KEY = 'automation-rules';
const REPLIES_KEY = 'automation-replies';
const PROPOSALS_KEY = 'automation-proposals';
const LOCK = 'automation';

const MAX_NEW_PROPOSALS = 50;
const KEEP_DECIDED_MS = 90 * 24 * 60 * 60 * 1000;
const INTERRUPTED = 'Cabin was closed while this was being sent. Check GitHub before retrying.';

export interface AutomationDependencies {
  db: Pick<CabinDatabase, 'getDocument' | 'saveDocument'>;
  /** Throws when no token is saved. */
  getClient(): Promise<GitHubClient>;
  getInbox(): Promise<InboxSnapshot | null>;
  getContributors(): Promise<ContributorSnapshot | null>;
  /** Cabin assigns people there on its own, so a rule must not suggest the same. */
  isAutoAssigned?(): Promise<(ref: ItemRef) => boolean>;
  onUpdated(): void;
  now?(): Date;
}

export interface AutomationState {
  rules: AutomationRule[];
  replies: SavedReply[];
  proposals: AutomationProposal[];
}

interface ProposalStore {
  proposals: StoredProposal[];
  /** Ids of decided proposals that were pruned, so they are never raised again. */
  decidedIds: string[];
}

const toPublic = ({ basis, sending, ...proposal }: StoredProposal): AutomationProposal => proposal;

/** Rules only create proposals. The one path that writes to GitHub starts in approve(). */
export class AutomationService {
  private lock = new KeyedLock();
  private sending = new Set<string>();

  constructor(private deps: AutomationDependencies) {}

  async get(): Promise<AutomationState> {
    const [rules, replies, { proposals }] = await Promise.all([this.getRules(), this.getReplies(), this.readStore()]);
    return { rules, replies, proposals: proposals.map(toPublic) };
  }

  async saveRules(rules: AutomationRule[]): Promise<void> {
    await this.lock.run(LOCK, async () => {
      const error = findRulesError(rules, await this.getReplies());
      if (error) throw new Error(error);

      const before = new Map((await this.getRules()).map((rule) => [rule.id, JSON.stringify(rule)]));
      const unchanged = new Set(
        rules.filter((rule) => rule.enabled && before.get(rule.id) === JSON.stringify(rule)).map((rule) => rule.id)
      );
      const store = await this.readStore();
      await this.deps.db.saveDocument(RULES_KEY, rules);
      await this.writeStore({
        ...store,
        proposals: store.proposals.filter((p) => p.status !== 'pending' || p.sending || unchanged.has(p.ruleId)),
      });
    });
    this.deps.onUpdated();
  }

  async saveReplies(replies: SavedReply[]): Promise<void> {
    await this.lock.run(LOCK, async () => {
      const error = findRepliesError(replies, await this.getRules());
      if (error) throw new Error(error);
      await this.deps.db.saveDocument(REPLIES_KEY, replies);
    });
    this.deps.onUpdated();
  }

  /** Raises new proposals and drops pending ones that no longer apply. Never contacts GitHub. */
  async evaluate(): Promise<{ proposals: AutomationProposal[]; capped: boolean }> {
    const result = await this.lock.run(LOCK, async () => {
      const [rules, replies, inbox, contributors, store] = await Promise.all([
        this.getRules(),
        this.getReplies(),
        this.deps.getInbox(),
        this.deps.getContributors(),
        this.readStore(),
      ]);
      const known = [...store.proposals, ...store.decidedIds.map((id) => ({ id }))];
      const isAutoAssigned = (await this.deps.isAutoAssigned?.()) ?? (() => false);
      const isHandled = ({ effect, target }: StoredProposal) => effect.type === 'assign' && isAutoAssigned(target);
      const found = evaluateRules(rules, replies, inbox, contributors, known, this.now()).filter((p) => !isHandled(p));
      const foundById = new Map(found.map((proposal) => [proposal.id, proposal]));

      const isUnknown = ({ basis, target }: StoredProposal) => {
        const snapshot = basis.trigger.startsWith('claim_') ? contributors : inbox;
        const name = `${target.owner}/${target.repo}`;
        return !snapshot?.fetchedAt || snapshot.warnings.some((warning) => sameName(warning.repository, name));
      };
      const kept = store.proposals.flatMap((proposal) => {
        if (proposal.status !== 'pending' || proposal.sending) return [proposal];
        const current = foundById.get(proposal.id);
        if (current) return [current];
        return isUnknown(proposal) && !isHandled(proposal) ? [proposal] : [];
      });

      const knownIds = new Set(store.proposals.map((proposal) => proposal.id));
      const added = found.filter((proposal) => !knownIds.has(proposal.id));
      const next = { ...store, proposals: [...kept, ...added.slice(0, MAX_NEW_PROPOSALS)] };
      const changed = JSON.stringify(next) !== JSON.stringify(store);
      const saved = changed ? await this.writeStore(next) : store;
      return { proposals: saved.proposals.map(toPublic), capped: added.length > MAX_NEW_PROPOSALS, changed };
    });
    if (result.changed) this.deps.onUpdated();
    return { proposals: result.proposals, capped: result.capped };
  }

  /** For use after a background refresh. */
  async evaluateInBackground(): Promise<void> {
    try {
      await this.evaluate();
    } catch (err: any) {
      console.error('[Automation] Evaluation failed:', err.message);
    }
  }

  /** Sends one proposal. A failure on GitHub's side is returned as status "failed". */
  async approve(id: string, editedBody?: string): Promise<AutomationProposal> {
    const client = await this.deps.getClient();

    // Saved before the call, so neither a second click nor a restart can send it again
    const proposal = await this.lock.run(LOCK, async () => {
      const store = await this.readStore();
      const current = this.findOpen(store, id);
      const { error, decidedAt, ...rest } = current;
      const next: StoredProposal = { ...rest, status: 'pending', sending: true };
      if (editedBody !== undefined) {
        if (next.effect.type !== 'comment') throw new Error('Only a comment can be edited.');
        if (!editedBody.trim()) throw new Error('The comment is empty.');
        next.effect = { type: 'comment', body: editedBody };
      }
      this.sending.add(id);
      try {
        await this.replace(store, next);
      } catch (err) {
        this.sending.delete(id);
        throw err;
      }
      return next;
    });

    try {
      let error: string | undefined;
      try {
        await executeProposal(client, proposal);
      } catch (err: any) {
        error = redactSecrets(err.message);
      }
      return await this.decide(id, { status: error ? 'failed' : 'done', error });
    } finally {
      this.sending.delete(id);
      this.deps.onUpdated();
    }
  }

  async dismiss(id: string): Promise<AutomationProposal> {
    const dismissed = await this.lock.run(LOCK, async () => {
      this.findOpen(await this.readStore(), id);
      return this.decideLocked(id, { status: 'dismissed' });
    });
    this.deps.onUpdated();
    return dismissed;
  }

  private decide(id: string, outcome: Pick<AutomationProposal, 'status' | 'error'>): Promise<AutomationProposal> {
    return this.lock.run(LOCK, () => this.decideLocked(id, outcome));
  }

  private async decideLocked(
    id: string,
    outcome: Pick<AutomationProposal, 'status' | 'error'>
  ): Promise<AutomationProposal> {
    const store = await this.readStore();
    const { sending, error, ...proposal } = store.proposals.find((p) => p.id === id)!;
    const decided: StoredProposal = { ...proposal, ...outcome, decidedAt: this.now().toISOString() };
    await this.replace(store, decided);
    return toPublic(decided);
  }

  private findOpen(store: ProposalStore, id: string): StoredProposal {
    const proposal = store.proposals.find((p) => p.id === id);
    if (!proposal) throw new Error('This proposal no longer applies.');
    if (proposal.sending) throw new Error('This proposal is already being sent.');
    if (proposal.status === 'done') throw new Error('This proposal was already sent.');
    if (proposal.status === 'dismissed') throw new Error('This proposal was dismissed.');
    return proposal;
  }

  private replace(store: ProposalStore, next: StoredProposal): Promise<ProposalStore> {
    return this.writeStore({ ...store, proposals: store.proposals.map((p) => (p.id === next.id ? next : p)) });
  }

  private async getRules(): Promise<AutomationRule[]> {
    return (await this.deps.db.getDocument<AutomationRule[]>(RULES_KEY)) ?? DEFAULT_RULES;
  }

  private async getReplies(): Promise<SavedReply[]> {
    return replaceOldDefaults((await this.deps.db.getDocument<SavedReply[]>(REPLIES_KEY)) ?? DEFAULT_REPLIES);
  }

  private async readStore(): Promise<ProposalStore> {
    const store = (await this.deps.db.getDocument<ProposalStore>(PROPOSALS_KEY)) ?? { proposals: [], decidedIds: [] };
    return {
      ...store,
      proposals: store.proposals.map((proposal) => {
        if (!proposal.sending || this.sending.has(proposal.id)) return proposal;
        const { sending, ...rest } = proposal;
        return { ...rest, status: 'failed', error: INTERRUPTED, decidedAt: rest.decidedAt ?? this.now().toISOString() };
      }),
    };
  }

  private async writeStore(store: ProposalStore): Promise<ProposalStore> {
    const oldest = new Date(this.now().getTime() - KEEP_DECIDED_MS).toISOString();
    const isOld = (p: StoredProposal) => p.status !== 'pending' && !!p.decidedAt && p.decidedAt < oldest;
    const next = {
      proposals: store.proposals.filter((p) => !isOld(p)),
      decidedIds: [...store.decidedIds, ...store.proposals.filter(isOld).map((p) => p.id)],
    };
    await this.deps.db.saveDocument(PROPOSALS_KEY, next);
    return next;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }
}
