import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationRule, ContributorSnapshot, InboxItem, InboxSnapshot, IssueClaim } from '@cabin/shared';
import { AutomationService } from '../src/automation/automation-service';
import { DEFAULT_REPLIES, DEFAULT_RULES } from '../src/automation/defaults';
import { evaluateRules, findRepliesError, findRulesError } from '../src/automation/engine';
import { findTemplateError, quoteTitle, renderTemplate } from '../src/automation/templates';

const NOW = new Date('2026-06-30T12:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

const pull = (overrides: Partial<InboxItem> = {}): InboxItem => ({
  owner: 'me',
  repo: 'app',
  number: 5,
  title: 'Fix login',
  url: 'https://github.com/me/app/pull/5',
  author: 'ana',
  authorIsBot: false,
  isFirstTimeContributor: false,
  isDraft: false,
  createdAt: ago(20),
  updatedAt: ago(10),
  labels: [],
  assignees: [],
  additions: 1,
  deletions: 1,
  changedFileCount: 1,
  files: [],
  filesTruncated: false,
  sensitiveFiles: [],
  headSha: 'a'.repeat(40),
  baseRef: 'main',
  ciStatus: 'passed',
  runsAwaitingApproval: [],
  mergeable: 'mergeable',
  reviewDecision: 'changes_requested',
  closingIssues: [1],
  nextAction: 'waiting_on_contributor',
  nextActionReason: '',
  ...overrides,
});
const claim = (overrides: Partial<IssueClaim> = {}): IssueClaim => ({
  owner: 'me',
  repo: 'app',
  number: 7,
  title: 'Dark mode',
  url: 'https://github.com/me/app/issues/7',
  labels: [],
  state: 'inactive',
  assignees: ['ana'],
  requests: [],
  linkedPullRequests: [],
  lastActivityAt: ago(9),
  ...overrides,
});
const request = (login: string, days: number) => ({ login, commentUrl: '', requestedAt: ago(days), excerpt: '' });
const requested = (...logins: string[]) =>
  claim({ state: 'unassigned_request', assignees: [], requests: logins.map((login, i) => request(login, 5 - i)) });

const inboxOf = (...items: InboxItem[]): InboxSnapshot => ({ items, fetchedAt: NOW.toISOString(), warnings: [] });
const contributorsOf = (...claims: IssueClaim[]): ContributorSnapshot => ({
  contributors: [],
  claims,
  overlaps: [],
  fetchedAt: NOW.toISOString(),
  warnings: [],
});
const rule = (trigger: AutomationRule['trigger'], action: AutomationRule['action'], extra = {}): AutomationRule => ({
  id: `${trigger}-${action.type}`,
  name: trigger,
  enabled: true,
  trigger,
  afterDays: 7,
  action,
  repositories: [],
  ...extra,
});
const comment = { type: 'comment', replyId: 'r' } as const;
const replies = [{ id: 'r', title: 'R', body: 'Hi {{author}}, {{title}} in {{repo}}#{{number}}, {{days}} days' }];
const run = (rules: AutomationRule[], pulls: InboxItem[], claims: IssueClaim[], existing: any[] = [], now = NOW) =>
  evaluateRules(rules, replies, inboxOf(...pulls), contributorsOf(...claims), existing, now);

describe('templates', () => {
  it('fills placeholders once, without expanding values', () => {
    const values = { author: '@ana', number: '5', title: '{{author}}', repo: 'me/app', days: '3' };
    expect(renderTemplate('{{ author }} {{title}} {{days}}', values)).toBe('@ana {{author}} 3');
  });

  it('makes hostile titles inert', () => {
    const quoted = quoteTitle('`x` @everyone\r\n\r\n# Big <img src=x> \u202eabc [a](https://evil.test)');
    expect(quoted).toMatch(/^`[^`\r\n]+`$/);
    expect(quoted).not.toMatch(/@everyone|<img|\u202e/);
    expect(quoteTitle(' \n ')).toBe('`untitled`');
  });

  it('rejects unknown and unclosed placeholders', () => {
    expect(findTemplateError('Hi {{author}} {{ days }}')).toBeNull();
    expect(findTemplateError('Hi {{name}}')).toContain('{{name}}');
    expect(findTemplateError('Hi {{author}')).toContain('not closed');
    expect(findRepliesError([{ id: 'r', title: 'R', body: '{{constructor}}' }], [])).toContain('Unknown placeholder');
  });
});

describe('rules', () => {
  it('ships valid defaults that are all off', () => {
    expect(findRulesError(DEFAULT_RULES, DEFAULT_REPLIES)).toBeNull();
    expect(findRepliesError(DEFAULT_REPLIES, DEFAULT_RULES)).toBeNull();
    expect(DEFAULT_RULES.some((r) => r.enabled)).toBe(false);
  });

  it('rejects pairs that make no sense', () => {
    expect(findRulesError([rule('pr_has_conflicts', { type: 'unassign' })], replies)).toContain('unassigning only');
    expect(findRulesError([rule('claim_inactive', { type: 'assign_requester' })], replies)).toContain('assigning only');
    expect(findRulesError([rule('claim_inactive', comment, { afterDays: 0 })], replies)).toContain('1 day');
    expect(findRulesError([rule('claim_inactive', comment)], [])).toContain('saved reply');
    expect(findRulesError([rule('claim_inactive', comment, { repositories: ['x'] })], replies)).toContain('owner/repo');
  });

  it('proposes for each trigger', () => {
    const [reminder] = run([rule('claim_inactive', comment)], [], [claim()]);
    expect(reminder).toMatchObject({ status: 'pending', target: { number: 7 } });
    expect(reminder.effect).toEqual({ type: 'comment', body: 'Hi @ana, `Dark mode` in me/app#7, 9 days' });

    const pulls = [
      pull(),
      pull({ number: 6, mergeable: 'conflicting', nextAction: 'review' }),
      pull({ number: 8, closingIssues: [], nextAction: 'review' }),
      pull({ number: 9, closingIssues: [], isDraft: true, nextAction: 'draft' }),
    ];
    const numbers = (trigger: AutomationRule['trigger']) => run([rule(trigger, comment)], pulls, []).map((p) => p.target.number);
    expect(numbers('pr_waiting_on_contributor')).toEqual([5]);
    expect(numbers('pr_has_conflicts')).toEqual([6]);
    expect(numbers('pr_missing_linked_issue')).toEqual([8]);
  });

  it('waits long enough, and respects the switch and the repositories', () => {
    expect(run([rule('claim_inactive', comment, { afterDays: 10 })], [], [claim()])).toEqual([]);
    expect(run([rule('claim_inactive', comment, { enabled: false })], [], [claim()])).toEqual([]);
    expect(run([rule('claim_inactive', comment, { repositories: ['me/other'] })], [], [claim()])).toEqual([]);
    expect(run([rule('claim_inactive', comment, { repositories: ['ME/App'] })], [], [claim()])).toHaveLength(1);
  });

  it('assigns the oldest requester unless they are over the limit', () => {
    const assign = rule('claim_requested', { type: 'assign_requester' });
    expect(run([assign], [], [requested('me', 'bob', 'ana')])[0].effect).toEqual({ type: 'assign', login: 'bob' });
    const snapshot = contributorsOf(requested('bob', 'ana'));
    snapshot.contributors = [{ login: 'Bob', overClaimLimit: true } as any];
    expect(evaluateRules([assign], replies, null, snapshot, [], NOW)).toEqual([]);
  });

  it('never proposes for bots or the owner', () => {
    const triggers = ['pr_waiting_on_contributor', 'pr_has_conflicts', 'pr_missing_linked_issue'] as const;
    const people = [{ author: 'Me' }, { author: 'dep[bot]' }, { author: 'dep', authorIsBot: true }, { author: 'unknown' }];
    const pulls = people.map((person) => pull({ ...person, mergeable: 'conflicting', closingIssues: [] }));
    expect(run(triggers.map((t) => rule(t, comment)), pulls, [])).toEqual([]);
    const unassign = rule('claim_inactive', { type: 'unassign' });
    expect(run([unassign], [], [claim({ assignees: ['me', 'x[bot]'] })])).toEqual([]);
    expect(run([unassign], [], [claim({ assignees: ['me', 'ana'] })])[0].effect).toEqual({ type: 'unassign', logins: ['ana'] });
  });

  it('skips labels that are already there', () => {
    const label = rule('pr_has_conflicts', { type: 'add_label', label: 'Conflict' });
    expect(run([label], [pull({ mergeable: 'conflicting', labels: ['conflict'] })], [])).toEqual([]);
  });

  it('raises a decided situation again only after new activity', () => {
    const rules = [rule('claim_inactive', comment), rule('pr_has_conflicts', comment)];
    const conflicting = pull({ mergeable: 'conflicting' });
    const first = run(rules, [conflicting], [claim()]);
    expect(first).toHaveLength(2);
    const decided = first.map(({ id }) => ({ id }));
    const later = new Date(NOW.getTime() + 86_400_000);
    // Our own comment changes updatedAt, which must not raise the conflict again
    expect(run(rules, [{ ...conflicting, updatedAt: ago(0) }], [claim()], decided, later)).toEqual([]);
    expect(run(rules, [{ ...conflicting, headSha: 'b'.repeat(40) }], [claim({ lastActivityAt: ago(8) })], decided)).toHaveLength(2);
  });
});

describe('AutomationService', () => {
  let documents: Map<string, string>;
  let target: any;
  let now: Date;
  let contributors: ContributorSnapshot;
  const issues = { createComment: vi.fn(), addLabels: vi.fn(), addAssignees: vi.fn(), removeAssignees: vi.fn() };
  const graphql = vi.fn();
  const onUpdated = vi.fn();
  const writes = () => Object.values(issues).reduce((sum, fn) => sum + fn.mock.calls.length, 0);
  const create = () =>
    new AutomationService({
      db: {
        getDocument: async (key: string) => (documents.has(key) ? JSON.parse(documents.get(key)!) : null),
        saveDocument: async (key: string, value: unknown) => void documents.set(key, JSON.stringify(value)),
      },
      getClient: async () => ({ graphql, rest: { issues } }) as any,
      getInbox: async () => inboxOf(),
      getContributors: async () => contributors,
      onUpdated,
      now: () => now,
    });
  let service: AutomationService;

  beforeEach(async () => {
    vi.resetAllMocks();
    documents = new Map();
    now = NOW;
    contributors = contributorsOf(claim());
    target = {
      __typename: 'Issue',
      issueState: 'OPEN',
      labels: { nodes: [] },
      assignees: { nodes: [{ login: 'ana' }] },
      comments: { nodes: [] },
      closedByPullRequestsReferences: { nodes: [] },
    };
    graphql.mockImplementation(async () => ({
      viewer: { login: 'me' },
      repository: { issueOrPullRequest: structuredClone(target) },
    }));
    service = create();
    await service.saveReplies([...DEFAULT_REPLIES, ...replies]);
    await service.saveRules([rule('claim_inactive', comment)]);
  });

  const propose = async () => (await service.evaluate()).proposals[0];
  const useRule = (...args: Parameters<typeof rule>) => service.saveRules([rule(...args)]);

  it('writes nothing without an approval', async () => {
    const { id } = await propose();
    await service.evaluateInBackground();
    await service.get();
    await service.saveRules([rule('claim_inactive', comment)]);
    await service.dismiss(id);
    await service.evaluate();
    await create().get();
    expect(graphql).not.toHaveBeenCalled();
    expect(writes()).toBe(0);
  });

  it('sends exactly the approved text, once, and never proposes it again', async () => {
    const { id } = await propose();
    expect(await service.approve(id, 'edited')).toMatchObject({ status: 'done', effect: { body: 'edited' } });
    expect(issues.createComment).toHaveBeenCalledExactlyOnceWith({
      owner: 'me',
      repo: 'app',
      issue_number: 7,
      body: 'edited',
      request: { retries: 0 },
    });
    await expect(service.approve(id)).rejects.toThrow('already sent');
    const { proposals } = await service.evaluate();
    expect(proposals.map((p) => p.status)).toEqual(['done']);
    expect(proposals[0]).not.toHaveProperty('basis');
  });

  it('sends once when approved twice at the same time', async () => {
    const { id } = await propose();
    let finish!: () => void;
    issues.createComment.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const first = service.approve(id);
    await expect(service.approve(id)).rejects.toThrow('already being sent');
    await expect(service.dismiss(id)).rejects.toThrow('already being sent');
    await vi.waitFor(() => expect(issues.createComment).toHaveBeenCalled());
    await service.evaluate();
    finish();
    expect((await first).status).toBe('done');
    expect(writes()).toBe(1);
  });

  it('marks a proposal that was being sent at shutdown as failed', async () => {
    const { id } = await propose();
    issues.createComment.mockReturnValue(new Promise(() => {}));
    void service.approve(id);
    await vi.waitFor(() => expect(issues.createComment).toHaveBeenCalled());

    service = create();
    const { proposals } = await service.get();
    expect(proposals[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('Check GitHub before retrying') });

    // The comment did arrive, so a retry must not post it twice
    const body = (proposals[0].effect as any).body;
    target.comments.nodes = [{ createdAt: NOW.toISOString(), body, author: { login: 'me' } }];
    expect((await service.approve(id)).status).toBe('done');
    expect(issues.createComment).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['closed', { issueState: 'CLOSED' }, 'is closed'],
    ['no longer assigned', { assignees: { nodes: [] } }, 'no longer assigned'],
    ['someone else assigned', { assignees: { nodes: [{ login: 'ana' }, { login: 'bob' }] } }, '@bob is now assigned'],
    ['a pull request appeared', { closedByPullRequestsReferences: { nodes: [{ number: 9 }] } }, '#9 now covers'],
    [
      'the assignee replied',
      { comments: { nodes: [{ createdAt: '2026-06-30T13:00:00Z', body: 'on it', author: { login: 'Ana' } }] } },
      'has replied',
    ],
  ])('refuses when the issue changed: %s', async (_name, change, message) => {
    const { id } = await propose();
    Object.assign(target, change);
    const result = await service.approve(id);
    expect(result).toMatchObject({ status: 'failed', error: expect.stringContaining(message) });
    expect(writes()).toBe(0);
    expect((await create().get()).proposals[0].error).toBe(result.error);
  });

  it('assigns and unassigns only the people it named', async () => {
    await useRule('claim_inactive', { type: 'unassign' });
    await service.approve((await propose()).id);
    expect(issues.removeAssignees.mock.calls[0][0]).toMatchObject({ issue_number: 7, assignees: ['ana'] });

    await useRule('claim_requested', { type: 'assign_requester' });
    contributors = contributorsOf(requested('bob'));
    target.assignees.nodes = [];
    issues.addAssignees.mockResolvedValue({ data: { assignees: [] } });
    const { id } = (await service.evaluate()).proposals.find((p) => p.effect.type === 'assign')!;
    expect(await service.approve(id)).toMatchObject({ status: 'failed', error: expect.stringContaining('cannot be assigned') });
    await expect(service.approve(id, 'text')).rejects.toThrow('Only a comment');

    target.assignees.nodes = [{ login: 'carl' }];
    expect((await service.approve(id)).error).toContain('assigned to @carl');
    expect(issues.addAssignees).toHaveBeenCalledTimes(1);
  });

  it('does not suggest an assignment that Cabin makes on its own', async () => {
    await useRule('claim_requested', { type: 'assign_requester' });
    contributors = contributorsOf(requested('bob'));
    const assigns = async () => (await service.evaluate()).proposals.filter((p) => p.effect.type === 'assign').length;
    expect(await assigns()).toBe(1);
    (service as any).deps.isAutoAssigned = async () => () => true;
    expect(await assigns()).toBe(0);
  });

  it('says when GitHub may have received the change', async () => {
    const { id } = await propose();
    issues.createComment.mockRejectedValueOnce(Object.assign(new Error('Bad gateway'), { status: 502 }));
    expect((await service.approve(id)).error).toContain('Check GitHub before retrying');
    issues.createComment.mockRejectedValueOnce(Object.assign(new Error('Locked'), { status: 403 }));
    expect((await service.approve(id)).error).toContain('GitHub refused this');
  });

  it('keeps the proposal pending when there is no token', async () => {
    const { id } = await propose();
    (service as any).deps.getClient = async () => {
      throw new Error('No GitHub token is saved.');
    };
    await expect(service.approve(id)).rejects.toThrow('No GitHub token');
    expect((await service.get()).proposals[0].status).toBe('pending');
  });

  it('drops pending proposals that no longer apply, but not when the data is missing', async () => {
    const { id } = await propose();
    contributors = { ...contributorsOf(), warnings: [{ repository: 'me/app', message: 'timeout' }] };
    expect((await propose()).id).toBe(id);
    contributors = contributorsOf(claim({ state: 'active' }));
    expect(await propose()).toBeUndefined();
    contributors = contributorsOf(claim());
    expect((await propose()).id).toBe(id);
    await useRule('claim_inactive', comment, { enabled: false });
    expect((await service.get()).proposals).toEqual([]);
  });

  it('adds at most 50 proposals per run', async () => {
    contributors = contributorsOf(...Array.from({ length: 60 }, (_, i) => claim({ number: i + 1 })));
    const first = await service.evaluate();
    expect([first.proposals.length, first.capped]).toEqual([50, true]);
    const second = await service.evaluate();
    expect([second.proposals.length, second.capped]).toEqual([60, false]);
  });

  it('forgets old decisions, but not that they were made', async () => {
    await service.dismiss((await propose()).id);
    now = new Date(NOW.getTime() + 91 * 86_400_000);
    await useRule('claim_inactive', comment);
    expect((await service.evaluate()).proposals).toEqual([]);
    expect(JSON.parse(documents.get('automation-proposals')!).decidedIds).toHaveLength(1);
  });

  it('replaces saved defaults of older versions that were never edited', async () => {
    const old =
      'Hi {{author}}, thank you for your work! This pull request now has conflicts with the target branch.\n\n' +
      'Please update your branch and resolve the conflicts. Then we can continue with the review.';
    const [reminder, , rebase] = DEFAULT_REPLIES;
    await service.saveReplies([{ ...reminder, body: 'my own' }, { ...rebase, body: old }, { ...rebase, id: 'copy', body: old }, ...replies]);
    const bodies = (await service.get()).replies.map(({ body }) => body);
    expect(bodies.slice(0, 3)).toEqual(['my own', rebase.body, old]);
  });

  it('protects replies that a rule uses', async () => {
    await expect(service.saveReplies(DEFAULT_REPLIES)).rejects.toThrow('uses this saved reply');
  });
});

describe('pull request checks', () => {
  const approve = async (trigger: AutomationRule['trigger'], item: InboxItem, target: object) => {
    const createComment = vi.fn();
    const documents = new Map<string, any>();
    const service = new AutomationService({
      db: { getDocument: async (k: string) => documents.get(k) ?? null, saveDocument: async (k: string, v: any) => void documents.set(k, v) } as any,
      getClient: async () =>
        ({
          graphql: async () => ({
            viewer: { login: 'me' },
            repository: {
              issueOrPullRequest: {
                __typename: 'PullRequest',
                pullState: 'OPEN',
                headRefOid: item.headSha,
                mergeable: 'CONFLICTING',
                reviewDecision: 'CHANGES_REQUESTED',
                closingIssuesReferences: { totalCount: 0 },
                ...target,
              },
            },
          }),
          rest: { issues: { createComment } },
        }) as any,
      getInbox: async () => inboxOf(item),
      getContributors: async () => null,
      onUpdated: () => {},
      now: () => NOW,
    });
    await service.saveRules([rule(trigger, { type: 'comment', replyId: 'needs-rebase' })]);
    const { proposals } = await service.evaluate();
    const result = await service.approve(proposals[0].id);
    return { ...result, writes: createComment.mock.calls.length };
  };

  it.each([
    ['pr_has_conflicts', { mergeable: 'MERGEABLE' }, 'conflicts are resolved'],
    ['pr_has_conflicts', { pullState: 'MERGED' }, 'is merged'],
    ['pr_missing_linked_issue', { closingIssuesReferences: { totalCount: 1 } }, 'now links an issue'],
    ['pr_waiting_on_contributor', { headRefOid: 'b'.repeat(40) }, 'New commits'],
    ['pr_waiting_on_contributor', { reviewDecision: 'APPROVED' }, 'new review'],
  ] as const)('%s is refused after %o', async (trigger, change, message) => {
    const item = pull({ mergeable: 'conflicting', closingIssues: [] });
    expect(await approve(trigger, item, change)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining(message),
      writes: 0,
    });
    expect(await approve(trigger, item, {})).toMatchObject({ status: 'done', writes: 1 });
  });
});
