import { beforeEach, describe, expect, it, vi } from 'vitest';

const github = vi.hoisted(() => ({
  fetchIssues: vi.fn(), fetchIssueDetail: vi.fn(), fetchIssueOptions: vi.fn(), applyIssueChange: vi.fn(),
  applyIssueChanges: vi.fn(), createIssue: vi.fn(), readOpenIssues: vi.fn(), fetchContributorData: vi.fn(),
  assignClaim: vi.fn(), unassignClaim: vi.fn(),
}));
vi.mock('@cabin/github', () => ({
  ...github,
  redactSecrets: (text: string) => text,
  EMPTY_CONTRIBUTOR_SNAPSHOT: { contributors: [], claims: [], overlaps: [], fetchedAt: null, warnings: [] },
}));

import { ContributorService } from '../src/contributor-service';
import { IssueService } from '../src/issue-service';
import { KeyedLock } from '../src/keyed-lock';
import { OpenIssuesReader } from '../src/open-issues';

const ref = { owner: 'me', repo: 'app', number: 1 };
const input = { owner: 'me', repo: 'app', title: 'T', body: '', labels: [], milestone: null };
const later = <T>(value: T, ms = 5) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

let deps: any;
let service: IssueService;
let documents: Map<string, unknown>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  documents = new Map();
  let count = 0;
  github.readOpenIssues.mockImplementation(() => later({ read: ++count }));
  github.fetchIssues.mockImplementation(async (_c, _p, _prev, _now, open) => ({ items: [], fetchedAt: `read ${open.read}`, warnings: [] }));
  github.fetchContributorData.mockImplementation(async (_c, _i, _p, _prev, _now, open) => ({ claims: [], fetchedAt: `read ${open.read}`, warnings: [] }));
  const client = { id: 1 };
  deps = {
    db: {
      getDocument: vi.fn(async (key: string) => documents.get(key) ?? null),
      saveDocument: vi.fn(async (key: string, value: unknown) => void documents.set(key, value)),
    },
    getClient: vi.fn(async () => client),
    getPolicy: vi.fn(async () => ({ maxActiveClaims: 2, claimInactiveDays: 7 })),
    openIssues: new OpenIssuesReader(github.readOpenIssues),
    assignLock: new KeyedLock(),
    onUpdated: vi.fn(),
    onChanged: vi.fn(),
  };
  service = new IssueService(deps);
});

describe('refresh', () => {
  it('shares a running refresh, then throttles unless forced or the token changed', async () => {
    const [a, b] = await Promise.all([service.refresh(), service.refresh(true)]);
    expect(a).toBe(b);
    await service.refresh();
    expect(github.fetchIssues).toHaveBeenCalledTimes(1);
    deps.getClient.mockResolvedValue({ id: 2 });
    await service.refresh();
    expect(github.fetchIssues).toHaveBeenCalledTimes(2);
    expect(github.readOpenIssues).toHaveBeenCalledTimes(2);
    expect(deps.onUpdated).toHaveBeenCalledTimes(2);
  });

  it('keeps the last good data when it fails', async () => {
    const good = await service.refresh();
    github.fetchIssues.mockRejectedValue(new Error('timeout'));
    await expect(service.refresh(true)).rejects.toThrow('Issue refresh failed: timeout');
    expect(await service.get()).toEqual(good);
  });

  it('asks for a token only when forced', async () => {
    deps.getClient.mockResolvedValue(null);
    expect((await service.refresh()).fetchedAt).toBeNull();
    await expect(service.refresh(true)).rejects.toThrow('No GitHub token');
  });

  it.each([false, true])('makes one issue query for issues and contributors (forced: %s)', async (force) => {
    const client = await deps.getClient();
    const github1 = { client };
    const contributors = new ContributorService({
      ...deps, getGitHub: async () => github1 as any, onUpdated: vi.fn(),
      getInbox: () => later({ items: [], fetchedAt: 'x', warnings: [] }, 30), // The inbox takes longer than the issues
    });
    const [people, issues] = await Promise.all([contributors.refresh(force), service.refresh(force)]);
    expect(github.readOpenIssues).toHaveBeenCalledTimes(1);
    expect(people.fetchedAt).toBe(issues.fetchedAt);
  });
});

describe('open issues reader', () => {
  it('forgets failures and what was read before a change', async () => {
    const reader: OpenIssuesReader = deps.openIssues;
    const client = await deps.getClient();
    github.readOpenIssues.mockRejectedValueOnce(new Error('down'));
    await expect(reader.read(client)).rejects.toThrow('down');
    const first = await reader.read(client);
    expect(await reader.read(client)).toBe(first);
    reader.invalidate();
    expect(await reader.read(client)).not.toBe(first);
    const second = await reader.read(client);
    expect(await reader.read(client, Date.now() + 10_000)).not.toBe(second);
  });
});

describe('changes', () => {
  it('uses the bulk path for several issues, and refreshes with new data afterwards', async () => {
    await service.refresh();
    github.applyIssueChange.mockResolvedValue({ ref, ok: true, message: '' });
    github.applyIssueChanges.mockResolvedValue([]);
    await service.change([ref], { type: 'reopen' });
    await vi.waitFor(async () => expect((await service.get()).fetchedAt).toBe('read 2'));
    expect(deps.onChanged).toHaveBeenCalledTimes(1);
    await service.change([ref, { ...ref, number: 2 }], { type: 'close', reason: 'completed' });
    expect(github.applyIssueChanges).toHaveBeenCalledTimes(1);
  });

  it('sends a double click once, for new issues and comments', async () => {
    github.createIssue.mockImplementation(() => later({ result: { ok: true, message: 'Created #8.' }, ref, url: 'https://x' }));
    const [a, b] = await Promise.all([service.create(input), service.create({ ...input })]);
    expect(a).toEqual({ ok: true, message: 'Created #8.', ref, url: 'https://x' });
    expect(b).toBe(a);
    expect(github.createIssue).toHaveBeenCalledTimes(1);
    await Promise.all([service.create(input), service.create({ ...input, title: 'Other' })]);
    expect(github.createIssue).toHaveBeenCalledTimes(3);

    github.applyIssueChange.mockImplementation(() => later({ ref, ok: true, message: '' }));
    await Promise.all([service.change([ref], { type: 'comment', body: 'x' }), service.change([ref], { type: 'comment', body: 'x' })]);
    expect(github.applyIssueChange).toHaveBeenCalledTimes(1);
  });

  it('assigns one person at a time', async () => {
    let running = 0;
    github.applyIssueChange.mockImplementation(async () => {
      expect(++running).toBe(1);
      await later(null);
      running--;
      return { ref, ok: true, message: '' };
    });
    const change = { type: 'assign' as const, login: 'ann', overrideLimit: false };
    await Promise.all([service.change([ref], change), service.change([{ ...ref, number: 2 }], { ...change, login: 'Ann' })]);
    expect(github.applyIssueChange).toHaveBeenCalledTimes(2);
  });
});

it('caches options for ten minutes, but not failures', async () => {
  vi.useFakeTimers();
  try {
    github.fetchIssueOptions.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ labels: [] });
    await expect(service.getOptions('me', 'app')).rejects.toThrow('down');
    await service.getOptions('me', 'app');
    await service.getOptions('Me', 'App');
    expect(github.fetchIssueOptions).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(10 * 60 * 1000);
    await service.getOptions('me', 'app');
    expect(github.fetchIssueOptions).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});
