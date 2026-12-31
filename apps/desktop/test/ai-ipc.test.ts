import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>() }));
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: any) => electron.handlers.set(channel, fn) },
}));

import { registerAiHandlers } from '../src/ipc/ai';

const send = vi.fn();
let dir: string;
let aiSettings: { aiTool: string | null; aiToolPaths: Record<string, string> };

const invoke = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!({}, ...args);

async function fakeTool(name: string, body: string): Promise<string> {
  const file = path.join(dir, name);
  await fs.writeFile(file, `#!/bin/sh\n${body}\n`);
  await fs.chmod(file, 0o755);
  return file;
}

beforeEach(async () => {
  vi.clearAllMocks();
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cabin-ai-ipc-'));
  aiSettings = {
    aiTool: 'antigravity',
    aiToolPaths: {
      antigravity: await fakeTool('agy', 'echo "An answer"'),
    },
  };
  registerAiHandlers({
    settings: { getAiSettings: async () => aiSettings },
    isTrustedSender: () => true,
    send,
  } as any);
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

it('refuses when AI is off, or for an unknown tool', async () => {
  await expect(invoke('review:chat', 'o', 'r', 1, 'q', '', 'other')).rejects.toThrow('Invalid arguments');
  aiSettings.aiTool = null;
  await expect(invoke('review:chat', 'o', 'r', 1, 'q', '', 'antigravity')).rejects.toThrow('AI review is off');
});

it('answers questions with the requested tool', async () => {
  expect(await invoke('review:chat', 'o', 'r', 1, 'Why?', 'context', 'antigravity')).toBe('An answer\n');
  expect(send).toHaveBeenCalledWith('review:chat-log', {
    owner: 'o', repo: 'r', prNumber: 1, tool: 'antigravity', chunk: 'An answer\n',
  });
});
