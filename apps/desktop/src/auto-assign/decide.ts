import { createHash } from 'crypto';
import { detectClaimRequests, isBotLogin, LISTED_COMMENTS, OpenIssue, OpenIssues, sameLogin } from '@cabin/github';
import { ContributorPolicy, ItemRef, mayAutoAssign, RepoRules } from '@cabin/shared';

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_REQUEST_AGE_DAYS = 30;
/** GitHub's names for deleted accounts, and the reader's own word for them. */
const DELETED_ACCOUNTS = ['ghost', 'unknown'];

interface Situation {
  /** The same as long as the person and their reason are the same. */
  key: string;
  ref: ItemRef;
  title: string;
  url: string;
  because: 'asked' | 'pull_request';
  pullNumber?: number;
}

export type Decision = Situation &
  (
    | {
        action: 'assign';
        login: string;
        /** Open issues they have, with the assignments of this run. */
        count: number;
      }
    | {
        action: 'needs_you';
        login: string | null;
        reason: 'other_pull' | 'several_authors' | 'old_request' | 'limit' | 'unread_comments';
        message: string;
        canAssign?: 'yes' | 'over_limit';
      }
  );

export interface DecideInput {
  open: OpenIssues;
  rules: Pick<RepoRules, 'autoAssign'>;
  policy: ContributorPolicy;
  now: Date;
  /** Situations that were dealt with. They are not decided again. */
  handled?: ReadonlySet<string>;
  /** `personKey` of everyone whose automatic assignment the user took back. */
  blocked?: ReadonlySet<string>;
  /** Assignments of this run, which `open` does not show yet. By lower-case login. */
  added?: ReadonlyMap<string, number>;
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);
const issueKey = ({ owner, repo, number }: ItemRef) => `${owner}/${repo}#${number}`.toLowerCase();
export const personKey = (ref: ItemRef, login: string) => `${issueKey(ref)}@${login.toLowerCase()}`;
/** An entry that waits for the user is another entry than the assignment that may follow. */
export const waitingId = (key: string, reason: string) => hash([key, reason]);

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** Pure. One decision per free issue that somebody asked for or works on, oldest reason first. */
export function decideAutoAssign(input: DecideInput): Decision[] {
  const { open, rules, policy, now } = input;
  const counts = new Map(input.added);
  for (const { issues } of open.repositories) {
    for (const login of issues.flatMap((issue) => issue.assignees.map((name) => name.toLowerCase()))) {
      counts.set(login, (counts.get(login) ?? 0) + 1);
    }
  }

  const found = open.repositories
    .filter((repository) => repository.complete && mayAutoAssign(rules, repository))
    .flatMap((repository) => repository.issues)
    .flatMap((issue) => findSituation(issue, open.maintainer, input.blocked ?? new Set(), now))
    .filter(({ decision }) => !input.handled?.has(decision.key))
    .sort((a, b) => a.since - b.since || a.decision.key.localeCompare(b.decision.key));

  return found.map(({ decision }) => {
    if (decision.action !== 'assign') return decision;
    const key = decision.login.toLowerCase();
    const count = counts.get(key) ?? 0;
    if (count < policy.maxActiveClaims) {
      counts.set(key, count + 1);
      return { ...decision, count };
    }
    return {
      ...decision,
      action: 'needs_you',
      reason: 'limit',
      message: limitMessage(decision.login, count, policy),
      canAssign: 'over_limit',
    };
  });
}

export const limitMessage = (login: string, count: number, { maxActiveClaims }: ContributorPolicy) =>
  `@${login} already has ${plural(count, 'issue')}. Your limit is ${maxActiveClaims}.`;

function findSituation(
  issue: OpenIssue,
  maintainer: string,
  blocked: ReadonlySet<string>,
  now: Date
): { decision: Decision; since: number }[] {
  if (issue.assignees.length > 0) return [];
  const { owner, repo, number, title, url } = issue;
  const ref = { owner, repo, number };
  const mayGet = (login: string) =>
    !sameLogin(login, maintainer) &&
    !sameLogin(login, owner) &&
    !isBotLogin(login) &&
    !DELETED_ACCOUNTS.includes(login.toLowerCase()) &&
    !blocked.has(personKey(ref, login));

  const pulls = issue.pulls.filter((pull) => pull.isOpen && pull.closesIssue);
  // Requests that ended with an unassignment are already left out
  const request = detectClaimRequests(issue, maintainer).find(({ login }) => mayGet(login));
  const authors = [...new Set(pulls.map((pull) => pull.login.toLowerCase()))];
  const wasRemoved = (login: string, since: string) =>
    issue.assignments.some((a) => a.type === 'unassigned' && sameLogin(a.login, login) && Date.parse(a.at) >= Date.parse(since));
  const own = pulls.find(
    (pull) => !pull.isBot && mayGet(pull.login) && !wasRemoved(pull.login, pull.createdAt ?? issue.createdAt)
  );
  if (!request && !own) return [];

  const because = request ? 'asked' : 'pull_request';
  const login = request?.login ?? own!.login;
  const evidence = request ? request.requestedAt : pulls.map((pull) => pull.number).sort((a, b) => a - b);
  const other = request && pulls.find((pull) => !sameLogin(pull.login, login));
  const pull = other ?? pulls.find((candidate) => sameLogin(candidate.login, login));
  const situation: Situation = {
    key: hash([issueKey(ref), login.toLowerCase(), because, evidence]),
    ref,
    title,
    url,
    because,
    ...(pull && { pullNumber: pull.number }),
  };
  const since = Date.parse(request?.requestedAt ?? own!.createdAt ?? own!.at);
  const ask = (rest: Pick<Extract<Decision, { action: 'needs_you' }>, 'login' | 'reason' | 'message' | 'canAssign'>) => [
    { since, decision: { ...situation, action: 'needs_you' as const, ...rest } },
  ];

  if (!request && authors.length > 1) {
    const message = `${authors.length} people have an open pull request for this issue. Choose who gets it.`;
    return ask({ login: null, reason: 'several_authors', message });
  }
  if (other) {
    const message = `@${login} asked first, but pull request #${other.number} by @${other.login} already covers this issue.`;
    return ask({ login, reason: 'other_pull', message, canAssign: 'yes' });
  }
  // Only the latest comments are read, so an earlier request could be among the others
  if (issue.commentCount > LISTED_COMMENTS) {
    const message = `This issue has ${issue.commentCount} comments, and Cabin reads only the latest. Check who asked first.`;
    return ask({ login, reason: 'unread_comments', message, canAssign: 'yes' });
  }
  const days = request ? Math.floor((now.getTime() - Date.parse(request.requestedAt)) / DAY_MS) : 0;
  if (request && now.getTime() - Date.parse(request.requestedAt) > MAX_REQUEST_AGE_DAYS * DAY_MS) {
    return ask({ login, reason: 'old_request', message: `@${login} asked ${days} days ago. Check if they still want it.`, canAssign: 'yes' });
  }
  return [{ since, decision: { ...situation, action: 'assign', login, count: 0 } }];
}
