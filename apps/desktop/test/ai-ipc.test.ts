import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>() }));
const getPullRequestDiff = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: any) => electron.handlers.set(channel, fn) },
}));
vi.mock('@cabin/git', () => ({
  GitService: class {
    getPullRequestDiff = getPullRequestDiff;
  },
  resolveRepoPath: (root: string) => root,
}));

import { registerAiHandlers } from '../src/ipc/ai';

const REVIEW = {
  summary: 's',
  overallRisk: 'low',
  confidence: 60,
  estimatedApprovalRecommendation: 'comment',
};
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
  getPullRequestDiff.mockResolvedValue('+const a = 1;');
  aiSettings = {
    aiTool: 'antigravity',
    aiToolPaths: {
      antigravity: await fakeTool('agy', `echo '${JSON.stringify(REVIEW)}'`),
      claude: await fakeTool('claude', 'sleep 60'),
    },
  };
  registerAiHandlers({
    reposDir: dir,
    settings: { getAiSettings: async () => aiSettings, getToken: async () => 't' },
    getGitHub: async () => ({ fetchPRDetails: async () => ({ base: { ref: 'main' } }) }),
    isTrustedSender: () => true,
    send,
  } as any);
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

it('reviews with the default tool and labels its log events', async () => {
  expect(await invoke('review:run-ai', 'o', 'r', 1, '')).toMatchObject({ summary: 's', tool: 'antigravity' });
  expect(getPullRequestDiff).toHaveBeenCalledWith(dir, 1, 'main');
  expect(send).toHaveBeenCalledWith(
    'review:log-update',
    expect.objectContaining({ owner: 'o', repo: 'r', prNumber: 1, tool: 'antigravity', chunk: expect.any(String) })
  );
});

it('refuses to run when AI is off, or for an unknown tool', async () => {
  await expect(invoke('review:run-ai', 'o', 'r', 1, '', 'other')).rejects.toThrow('Invalid arguments');
  aiSettings.aiTool = null;
  await expect(invoke('review:run-ai', 'o', 'r', 1, '', 'claude')).rejects.toThrow('AI review is off');
  await expect(invoke('review:chat', 'o', 'r', 1, 'q', '', 'claude')).rejects.toThrow('AI review is off');
});

it('runs two tools at once, but not the same one twice, and cancels only the given one', async () => {
  const slow = invoke('review:run-ai', 'o', 'r', 1, '', 'claude');
  const slowResult = expect(slow).rejects.toThrow('was cancelled');
  await vi.waitFor(() => expect(send).toHaveBeenCalled());
  await expect(invoke('review:run-ai', 'O', 'R', 1, '', 'claude')).rejects.toThrow('already reviewing');
  expect(await invoke('review:run-ai', 'o', 'r', 1, '')).toMatchObject({ tool: 'antigravity' });

  await invoke('ai:cancel', 'o', 'r', 2, 'claude');
  await invoke('ai:cancel', 'o', 'r', 1, 'claude');
  await slowResult;
});

it('answers questions with the requested tool', async () => {
  aiSettings.aiToolPaths.antigravity = await fakeTool('chat', 'echo "An answer"');
  expect(await invoke('review:chat', 'o', 'r', 1, 'Why?', 'context', 'antigravity')).toBe('An answer\n');
  expect(send).toHaveBeenCalledWith('review:chat-log', {
    owner: 'o', repo: 'r', prNumber: 1, tool: 'antigravity', chunk: 'An answer\n',
  });
});
