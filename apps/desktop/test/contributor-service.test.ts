import { beforeEach, describe, expect, it, vi } from 'vitest';

const github = vi.hoisted(() => ({ fetchContributorData: vi.fn(), assignClaim: vi.fn(), unassignClaim: vi.fn() }));
vi.mock('@cabin/github', () => ({
  ...github,
  EMPTY_CONTRIBUTOR_SNAPSHOT: { contributors: [], claims: [], overlaps: [], fetchedAt: null, warnings: [] },
}));

import { ContributorService } from '../src/contributor-service';

const snapshot = (fetchedAt: string) => ({ contributors: [], claims: [], overlaps: [], fetchedAt, warnings: [] });
const inbox = { items: [], fetchedAt: 'inbox', warnings: [] };
const input = { owner: 'me', repo: 'app', number: 1, login: 'ann', overrideLimit: false };

let documents: Map<string, unknown>;
let deps: any;
let service: ContributorService;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  documents = new Map();
  let count = 0;
  github.fetchContributorData.mockImplementation(async () => snapshot(`fetch ${++count}`));
  const client = { client: { id: 1 } };
  deps = {
    db: {
      getDocument: vi.fn(async (key: string) => documents.get(key) ?? null),
      saveDocument: vi.fn(async (key: string, value: unknown) => void documents.set(key, value)),
    },
    getGitHub: vi.fn(async () => client),
    getInbox: vi.fn(async () => inbox),
    onUpdated: vi.fn(),
  };
  service = new ContributorService(deps);
});

describe('refresh', () => {
  it('shares a running refresh, then throttles unless forced', async () => {
    const [a, b] = await Promise.all([service.refresh(), service.refresh(true)]);
    expect(a).toBe(b);
    await service.refresh();
    expect(github.fetchContributorData).toHaveBeenCalledTimes(1);
    await service.refresh(true);
    expect(github.fetchContributorData).toHaveBeenCalledTimes(2);
    expect(deps.onUpdated).toHaveBeenCalledTimes(2);
  });

  it('does not let a throttled call swallow a forced one', async () => {
    await service.refresh();
    await Promise.all([service.refresh(false), service.refresh(true)]);
    expect(github.fetchContributorData).toHaveBeenCalledTimes(2);
  });

  it('does not throttle after the token changed', async () => {
    await service.refresh();
    deps.getGitHub.mockResolvedValue({ client: { id: 2 } });
    await service.refresh();
    expect(github.fetchContributorData).toHaveBeenCalledTimes(2);
  });

  it('keeps the last good data when it fails', async () => {
    const good = await service.refresh();
    github.fetchContributorData.mockRejectedValue(new Error('timeout'));
    await expect(service.refresh(true)).rejects.toThrow('Contributor refresh failed: timeout');
    expect(await service.getSnapshot()).toEqual(good);
  });

  it('asks for a token only when forced', async () => {
    deps.getGitHub.mockResolvedValue(null);
    expect((await service.refresh()).fetchedAt).toBeNull();
    await expect(service.refresh(true)).rejects.toThrow('No GitHub token');
  });

  it('goes on without the inbox, and says so', async () => {
    deps.getInbox.mockRejectedValue(new Error('offline'));
    const result = await service.refresh();
    expect(github.fetchContributorData.mock.calls[0][1].fetchedAt).toBeNull();
    expect(result.warnings[0].message).toContain('offline');
  });
});

describe('policy', () => {
  it('falls back to the defaults for missing or damaged data', async () => {
    expect(await service.getPolicy()).toEqual({ maxActiveClaims: 2, claimInactiveDays: 7 });
    documents.set('contributor-policy', { maxActiveClaims: 'x' });
    expect((await service.getPolicy()).maxActiveClaims).toBe(2);
  });

  it('is applied right after it was saved', async () => {
    await service.refresh();
    await service.savePolicy({ maxActiveClaims: 5, claimInactiveDays: 3 });
    await vi.waitFor(() => expect(github.fetchContributorData).toHaveBeenCalledTimes(2));
    expect(github.fetchContributorData.mock.calls[1][2]).toEqual({ maxActiveClaims: 5, claimInactiveDays: 3 });
  });
});

describe('actions', () => {
  it('refreshes after a success, also when an older refresh is running', async () => {
    github.assignClaim.mockResolvedValue({ ok: true });
    let finish!: (value: unknown) => void;
    github.fetchContributorData.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const running = service.refresh();
    await vi.waitFor(() => expect(github.fetchContributorData).toHaveBeenCalled());
    await service.assign(input);
    finish(snapshot('old'));
    await running;
    await vi.waitFor(() => expect(github.fetchContributorData).toHaveBeenCalledTimes(2));
  });

  it('does not refresh after a refusal', async () => {
    github.unassignClaim.mockResolvedValue({ ok: false });
    await service.unassign({ owner: 'me', repo: 'app', number: 1 }, 'ann');
    expect(github.fetchContributorData).not.toHaveBeenCalled();
  });

  it('runs assignments of one person one after another', async () => {
    const order: string[] = [];
    github.assignClaim.mockImplementation(async (_client: unknown, { number }: any) => {
      order.push(`start ${number}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(`end ${number}`);
      return { ok: false };
    });
    await Promise.all([service.assign(input), service.assign({ ...input, number: 2, login: 'Ann' })]);
    expect(order).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
  });
});
