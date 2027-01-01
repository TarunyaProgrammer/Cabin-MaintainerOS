import { beforeEach, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>() }));
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, fn: any) => electron.handlers.set(channel, fn) } }));

import { registerAutoAssignHandlers } from '../src/ipc/auto-assign';

const autoAssign = { list: vi.fn(async () => []), undo: vi.fn(async () => 'undone'), preview: vi.fn(async () => 'preview') };
let trusted: boolean;
const invoke = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!({}, ...args);

beforeEach(() => {
  vi.clearAllMocks();
  trusted = true;
  registerAutoAssignHandlers({ autoAssign, isTrustedSender: () => trusted } as any);
});

it('passes valid calls on', async () => {
  const id = 'a'.repeat(32);
  expect(await invoke('auto-assign:list')).toEqual([]);
  expect(await invoke('auto-assign:undo', id)).toBe('undone');
  expect(await invoke('auto-assign:preview', ['me/app'])).toBe('preview');
  expect(autoAssign.undo).toHaveBeenCalledWith(id);
  expect(autoAssign.preview).toHaveBeenCalledWith(['me/app']);
});

it('rejects invalid arguments and foreign senders', async () => {
  await expect(invoke('auto-assign:undo', '../x')).rejects.toThrow('Invalid arguments');
  await expect(invoke('auto-assign:preview', ['me'])).rejects.toThrow('Invalid arguments');
  await expect(invoke('auto-assign:list', 1)).rejects.toThrow('Invalid arguments');
  trusted = false;
  await expect(invoke('auto-assign:undo', 'a'.repeat(32))).rejects.toThrow('untrusted');
  expect(autoAssign.undo).not.toHaveBeenCalled();
});
