import { z } from 'zod';
import type { ItemRef } from './maintainer';

export const RepoListSchema = z
  .array(z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/, 'Repositories must have the form owner/repository'))
  .max(1000);

/** What Cabin may do in which repository. Entries are "owner/repo", compared without case. */
export const RepoRulesSchema = z.object({
  /** Cabin assigns people here without asking. Empty means nowhere. */
  autoAssign: RepoListSchema.default([]),
  /** Null until the user chooses, which means every owned repository. Empty means nowhere. */
  notify: RepoListSchema.nullable().default(null),
});
export type RepoRules = z.infer<typeof RepoRulesSchema>;

/** Without the defaults, which would reset the field an update leaves out. */
export const RepoRulesUpdateSchema = z.object({
  autoAssign: RepoRulesSchema.shape.autoAssign.unwrap().optional(),
  notify: RepoRulesSchema.shape.notify.unwrap().optional(),
});
export type RepoRulesUpdate = z.infer<typeof RepoRulesUpdateSchema>;

const includesRepo = (names: string[], { owner, repo }: { owner: string; repo: string }) =>
  names.some((name) => name.toLowerCase() === `${owner}/${repo}`.toLowerCase());

export const mayAutoAssign = (rules: Pick<RepoRules, 'autoAssign'>, ref: { owner: string; repo: string }): boolean =>
  includesRepo(rules.autoAssign, ref);

export const mayNotify = (rules: RepoRules, ref: { owner: string; repo: string }): boolean =>
  rules.notify === null || includesRepo(rules.notify, ref);

/** One decision of the automatic assignment, newest first in its log. */
export interface AutoAssignment {
  id: string;
  ref: ItemRef;
  title: string;
  url: string;
  /** The person it is about. Null when several people qualify. */
  login: string | null;
  /** `needs_you`: Cabin did not assign anyone, and `message` says why. */
  status: 'assigned' | 'needs_you' | 'failed' | 'undone';
  /** Why this person: they asked in a comment, or their open pull request closes the issue. */
  because: 'asked' | 'pull_request';
  pullNumber?: number;
  /** One plain sentence for the user. */
  message: string;
  /** Only on `needs_you`: the user can still assign this person, or only past the claim limit. */
  canAssign?: 'yes' | 'over_limit';
  at: string;
}

/** What the automatic assignment would do right now. Nothing was changed on GitHub. */
export interface AutoAssignPreview {
  assign: { ref: ItemRef; title: string; url: string; login: string }[];
  /** Issues where the user has to decide. */
  needsYou: number;
  /** Repositories GitHub did not return completely, so nothing was decided there. */
  incomplete: string[];
}
