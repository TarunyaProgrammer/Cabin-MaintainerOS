import { beforeEach, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>() }));
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, fn: any) => electron.handlers.set(channel, fn) } }));

import { ContributorService } from '../src/contributor-service';
import { registerContributorHandlers } from '../src/ipc/contributors';

const getGitHub = vi.fn();
const invoke = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!({}, ...args);

beforeEach(() => {
  getGitHub.mockReset();
  registerContributorHandlers({
    contributors: new ContributorService({
      db: { getDocument: async () => null, saveDocument: vi.fn() },
      getGitHub: async () => null,
      getInbox: async () => ({ items: [], fetchedAt: null, warnings: [] }),
      onUpdated: vi.fn(),
    }),
    getGitHub,
    send: vi.fn(),
    isTrustedSender: () => true,
  } as any);
});

it('rejects invalid arguments', async () => {
  const ref = { owner: 'me', repo: 'app', number: 1 };
  const bad: [string, ...unknown[]][] = [
    ['contributors:assign', { ...ref, login: '../x' }],
    ['contributors:assign', { ...ref, number: 0, login: 'ann' }],
    ['contributors:unassign', { ...ref, repo: '..' }, 'ann'],
    ['contributors:unassign', ref, 'a b'],
    ['contributors:save-policy', { maxActiveClaims: 0, claimInactiveDays: 7 }],
    ['contributors:refresh', 'yes'],
  ];
  for (const [channel, ...args] of bad) await expect(invoke(channel, ...args)).rejects.toThrow('Invalid arguments');
  expect(getGitHub).not.toHaveBeenCalled();
});

it('returns the empty snapshot and default policy without a token', async () => {
  expect(await invoke('contributors:get')).toMatchObject({ claims: [], fetchedAt: null });
  expect(await invoke('contributors:get-policy')).toEqual({ maxActiveClaims: 2, claimInactiveDays: 7 });
  await expect(invoke('contributors:assign', { owner: 'me', repo: 'app', number: 1, login: 'ann' })).rejects.toThrow('No GitHub token');
});
