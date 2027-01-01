import type { CabinDatabase } from '@cabin/database';
import { RepoRules, RepoRulesSchema, RepoRulesUpdate } from '@cabin/shared';
import { KeyedLock } from './keyed-lock';

const DOCUMENT_KEY = 'repo-rules';

/** Each field on its own. A list that cannot be read must never turn into permission to assign. */
function parseRules(stored: unknown): RepoRules {
  const source = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  const { autoAssign, notify } = RepoRulesSchema.shape;
  return {
    autoAssign: autoAssign.safeParse(source.autoAssign).data ?? [],
    notify: notify.safeParse(source.notify).data ?? null,
  };
}

export class RepoRulesService {
  private lock = new KeyedLock();

  constructor(
    private db: Pick<CabinDatabase, 'getDocument' | 'saveDocument'>,
    private onUpdated: (rules: RepoRules) => void
  ) {}

  async get(): Promise<RepoRules> {
    return parseRules(await this.db.getDocument(DOCUMENT_KEY));
  }

  async save(update: RepoRulesUpdate): Promise<RepoRules> {
    const rules = await this.lock.run(DOCUMENT_KEY, async () => {
      const current = await this.get();
      const next: RepoRules = {
        autoAssign: update.autoAssign ?? current.autoAssign,
        notify: update.notify === undefined ? current.notify : update.notify,
      };
      await this.db.saveDocument(DOCUMENT_KEY, next);
      return next;
    });
    this.onUpdated(rules);
    return rules;
  }
}
