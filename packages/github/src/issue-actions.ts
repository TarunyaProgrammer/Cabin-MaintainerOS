import type { Octokit } from 'octokit';
import {
  ActionResult,
  BULK_ISSUE_CHANGES,
  ContributorPolicy,
  IssueChange,
  ItemRef,
  MAX_ISSUES_PER_CHANGE,
  NewIssue,
  RepoRef,
} from '@cabin/shared';
import { assignTo, countAssignedIssues, Outcome, unassignFrom } from './claim-actions';
import { errorMessage, sameLogin } from './common';
import { repoKey, time } from './issue-facts';
import { fetchLabels } from './issues';

/** On top of the pause that the client itself keeps between writes. */
const BULK_DELAY_MS = 300;
const NOTHING_TO_CHANGE = 'There is nothing to change:';

/** A repeated POST could comment or create twice, and waiting out a rate limit would block the user. */
const ONCE = { retries: 0, failFast: true };

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const done = (message: string): Outcome => ({ ok: true, message });
const refuse = (message: string): Outcome => ({ ok: false, message });
const unchanged = (why: string): Outcome => done(`${NOTHING_TO_CHANGE} ${why}`);
const quote = (names: string[]) => names.map((name) => `"${name}"`).join(', ');
const labelWord = (names: string[]) => (names.length === 1 ? 'label' : 'labels');
const hasName = (names: string[], name: string) => names.some((other) => sameLogin(other, name));

export function isRateLimit(err: any): boolean {
  const remaining = err?.response?.headers?.['x-ratelimit-remaining'];
  const types = [...(err?.errors ?? []), ...(err?.data?.errors ?? [])].map((error: any) => error?.type);
  return (
    err?.status === 429 ||
    types.includes('RATE_LIMITED') ||
    (err?.status === 403 && (String(remaining) === '0' || !!err.response?.headers?.['retry-after'])) ||
    /rate limit/i.test(String(err?.message ?? ''))
  );
}

/** Failed before anything was sent. */
class NotSentError extends Error {}

function describeFailure(err: any): string {
  const message = errorMessage(err);
  if (err instanceof NotSentError) return `Nothing was changed: ${message}`;
  if (isRateLimit(err)) return `GitHub is limiting requests. Try again in a few minutes. (${message})`;
  if (err?.status >= 400 && err.status < 500) return `GitHub refused this: ${message}`;
  // The request may have arrived even though the answer did not
  return `GitHub did not confirm this. Check GitHub before you try again. (${message})`;
}

/** What several changes of one call share, so a bulk change does not read it again for each issue. */
class ChangeRun {
  private labels = new Map<string, string[]>();
  private assigned = new Map<string, number>();

  constructor(
    private client: Octokit,
    private policy: ContributorPolicy
  ) {}

  /** The names as the repository writes them. GitHub would silently create an unknown label. */
  async resolveLabels(repo: RepoRef, names: string[]): Promise<{ known: string[]; unknown: string[] }> {
    const key = repoKey(repo);
    if (!this.labels.has(key)) {
      const labels = await fetchLabels(this.client, repo, { request: ONCE });
      this.labels.set(key, labels.map(({ name }) => name));
    }
    const existing = this.labels.get(key)!;
    const known = names.map((name) => existing.find((other) => sameLogin(other, name)));
    return {
      known: [...new Set(known.filter((name) => name !== undefined))],
      unknown: names.filter((_, index) => known[index] === undefined),
    };
  }

  async apply(ref: ItemRef, change: IssueChange): Promise<Outcome> {
    const { client } = this;
    const { owner, repo, number } = ref;
    const target = { owner, repo, issue_number: number, request: ONCE };
    const { data: issue } = await client.rest.issues.get(target).catch((err) => {
      throw isRateLimit(err) ? err : new NotSentError(errorMessage(err));
    });

    if (issue.pull_request) return refuse(`#${number} is a pull request, not an issue.`);
    const isOpen = issue.state === 'open';
    if (change.type === 'close' && !isOpen) return unchanged('it is already closed.');
    if (change.type === 'reopen' && isOpen) return unchanged('it is already open.');
    if (!isOpen && change.type !== 'reopen' && change.type !== 'comment') {
      return refuse(`#${number} is closed. Reopen it first.`);
    }
    const current = issue.labels.map((label) => (typeof label === 'string' ? label : (label.name ?? '')));

    switch (change.type) {
      case 'comment':
        await client.rest.issues.createComment({ ...target, body: change.body });
        return done('Comment sent.');

      case 'add_labels': {
        const { known, unknown } = await this.resolveLabels(ref, change.labels);
        if (unknown.length > 0) {
          return refuse(`${owner}/${repo} has no ${labelWord(unknown)} ${quote(unknown)}. Create it on GitHub first.`);
        }
        const missing = known.filter((name) => !hasName(current, name));
        if (missing.length === 0) return unchanged(`it already has ${quote(known)}.`);
        const { data } = await client.rest.issues.addLabels({ ...target, labels: missing });
        const ignored = missing.filter((name) => !hasName(data.map((label) => label.name), name));
        if (ignored.length > 0) return refuse(`GitHub did not add the ${labelWord(ignored)} ${quote(ignored)}.`);
        return done(`Added the ${labelWord(missing)} ${quote(missing)}.`);
      }

      case 'remove_labels': {
        const present = current.filter((name) => hasName(change.labels, name));
        if (present.length === 0) return unchanged(`it does not have ${quote(change.labels)}.`);
        for (const name of present) {
          await client.rest.issues.removeLabel({ ...target, name }).catch((err) => {
            if (err?.status !== 404) throw err; // Somebody else was faster
          });
        }
        return done(`Removed the ${labelWord(present)} ${quote(present)}.`);
      }

      case 'assign':
        return this.assign(ref, change, issue);

      case 'unassign':
        return unassignFrom(client, ref, change.login, issue, ONCE);

      case 'set_milestone': {
        if ((issue.milestone?.number ?? null) === change.milestone) {
          return unchanged(change.milestone === null ? 'it has no milestone.' : 'it already has this milestone.');
        }
        const { data } = await client.rest.issues.update({ ...target, milestone: change.milestone });
        if ((data.milestone?.number ?? null) !== change.milestone) return refuse('GitHub did not change the milestone.');
        return done(data.milestone ? `Moved to the milestone "${data.milestone.title}".` : 'Removed the milestone.');
      }

      case 'close':
        await client.rest.issues.update({ ...target, state: 'closed', state_reason: change.reason });
        return done(change.reason === 'completed' ? 'Closed as completed.' : 'Closed as not planned.');

      case 'reopen':
        await client.rest.issues.update({ ...target, state: 'open', state_reason: 'reopened' });
        return done('Reopened.');

      case 'edit':
        if (time(issue.updated_at) !== time(change.expectedUpdatedAt)) {
          return refuse(`#${number} changed since you opened it. Load it again, then repeat your edit.`);
        }
        if (issue.title === change.title && (issue.body ?? '') === change.body) return unchanged('the text is the same.');
        await client.rest.issues.update({ ...target, title: change.title, body: change.body });
        return done('Saved.');
    }
  }

  private async assign(
    ref: ItemRef,
    { login, overrideLimit }: Extract<IssueChange, { type: 'assign' }>,
    issue: Awaited<ReturnType<Octokit['rest']['issues']['get']>>['data']
  ): Promise<Outcome> {
    // GitHub's own count can lag behind the assignments made a moment ago
    const key = `${ref.owner}/${login}`.toLowerCase();
    const countAssigned = async (owner: string) => {
      if (!this.assigned.has(key)) {
        this.assigned.set(key, await countAssignedIssues(this.client, owner, login, ONCE));
      }
      return this.assigned.get(key)!;
    };
    const wasAssigned = !!issue.assignees?.some((user) => sameLogin(user.login, login));
    const outcome = await assignTo(this.client, { ...ref, login, overrideLimit }, this.policy, issue, {
      countAssigned,
      request: ONCE,
    });
    if (outcome.ok && !wasAssigned && this.assigned.has(key)) this.assigned.set(key, this.assigned.get(key)! + 1);
    return outcome;
  }
}

const toRef = ({ owner, repo, number }: ItemRef): ItemRef => ({ owner, repo, number });

/** Applies one change after reading the issue again. A refusal is a result, not an exception. */
export async function applyIssueChange(
  client: Octokit,
  ref: ItemRef,
  change: IssueChange,
  policy: ContributorPolicy
): Promise<ActionResult> {
  try {
    return { ref: toRef(ref), ...(await new ChangeRun(client, policy).apply(ref, change)) };
  } catch (err) {
    return { ref: toRef(ref), ...refuse(describeFailure(err)) };
  }
}

function findBulkProblem(refs: ItemRef[], change: IssueChange): string | null {
  if (!BULK_ISSUE_CHANGES.includes(change.type)) return 'this change can only be made to one issue at a time.';
  if (refs.length > MAX_ISSUES_PER_CHANGE) return `at most ${MAX_ISSUES_PER_CHANGE} issues can be changed at once.`;
  // Milestone numbers mean something else in every repository
  if (change.type === 'set_milestone' && change.milestone !== null && new Set(refs.map(repoKey)).size > 1) {
    return 'a milestone belongs to one repository, and these issues are from several.';
  }
  return null;
}

/** Changes issues one after another. A failed one does not stop the rest, but a rate limit does. */
export async function applyIssueChanges(
  client: Octokit,
  refs: ItemRef[],
  change: IssueChange,
  policy: ContributorPolicy,
  sleep: (ms: number) => Promise<void> = wait
): Promise<ActionResult[]> {
  const unique = [...new Map(refs.map((ref) => [`${repoKey(ref)}#${ref.number}`, toRef(ref)])).values()];
  const problem = findBulkProblem(unique, change);
  if (problem) return unique.map((ref) => ({ ref, ...refuse(`Nothing was changed: ${problem}`) }));

  const run = new ChangeRun(client, policy);
  const results: ActionResult[] = [];
  let isLimited = false;
  for (const ref of unique) {
    if (isLimited) {
      results.push({ ref, ...refuse('Not done, because GitHub is limiting requests. Try again in a few minutes.') });
      continue;
    }
    if (results.length > 0) await sleep(BULK_DELAY_MS);
    try {
      results.push({ ref, ...(await run.apply(ref, change)) });
    } catch (err) {
      isLimited = isRateLimit(err);
      results.push({ ref, ...refuse(describeFailure(err)) });
    }
  }
  return results;
}

export interface IssueCreation {
  result: Outcome;
  ref: ItemRef | null;
  url: string | null;
}

export async function createIssue(client: Octokit, input: NewIssue): Promise<IssueCreation> {
  const { owner, repo, title, body, milestone } = input;
  const failed = (message: string): IssueCreation => ({ result: refuse(message), ref: null, url: null });
  let labels: string[] = [];
  try {
    if (input.labels.length > 0) {
      const existing = (await fetchLabels(client, input, { request: ONCE })).map(({ name }) => name);
      const unknown = input.labels.filter((name) => !hasName(existing, name));
      if (unknown.length > 0) return failed(`${owner}/${repo} has no ${labelWord(unknown)} ${quote(unknown)}.`);
      labels = existing.filter((name) => hasName(input.labels, name));
    }
  } catch (err) {
    return failed(`Nothing was created: ${errorMessage(err)}`);
  }
  try {
    const { data } = await client.rest.issues.create({
      owner,
      repo,
      title,
      body,
      labels,
      ...(milestone !== null && { milestone }),
      request: ONCE,
    });
    return {
      result: done(`Created #${data.number}.`),
      ref: { owner, repo, number: data.number },
      url: data.html_url,
    };
  } catch (err) {
    return failed(describeFailure(err));
  }
}
