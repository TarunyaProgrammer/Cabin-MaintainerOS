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
const STYLE = { instructions: '', examples: [] };
const graphql = vi.fn();
let writingStyle: Record<'get' | 'getForWriting' | 'save' | 'learn', ReturnType<typeof vi.fn>>;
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
  writingStyle = { get: vi.fn(async () => STYLE), getForWriting: vi.fn(async () => STYLE), save: vi.fn(async (style: object) => style), learn: vi.fn(async () => STYLE) };
  registerAiHandlers({
    writingStyle,
    getGitHub: async () => ({ client: { graphql } }),
    settings: { getAiSettings: async () => aiSettings },
    isTrustedSender: () => true,
    send,
  } as any);
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

it('refuses when AI is off, or for an unknown tool', async () => {
  await expect(invoke('review:chat', 'o', 'r', 1, 'q', '', 'other')).rejects.toThrow('Invalid arguments');
  aiSettings.aiTool = null;
  await expect(invoke('review:chat', 'o', 'r', 1, 'q', '', 'antigravity')).rejects.toThrow('AI is off');
});

it('answers questions with the requested tool', async () => {
  expect(await invoke('review:chat', 'o', 'r', 1, 'Why?', 'context', 'antigravity')).toBe('An answer\n');
  expect(send).toHaveBeenCalledWith('review:chat-log', {
    owner: 'o', repo: 'r', prNumber: 1, tool: 'antigravity', chunk: 'An answer\n',
  });
});

it('writes a reply from the note and the conversation, and posts nothing', async () => {
  const answer = JSON.stringify({ texts: [{ id: 'comment', text: '@ann yes, go ahead.' }] });
  aiSettings.aiToolPaths.antigravity = await fakeTool('writer', `cat <<'END'\n${answer}\nEND`);
  graphql.mockResolvedValue({
    viewer: { login: 'me' },
    repository: { item: { title: 'T', body: 'Can I take it?', author: { __typename: 'User', login: 'ann' } } },
  });
  const input = { ref: { owner: 'o', repo: 'r', number: 1 }, kind: 'issue_reply', note: 'yes' };
  expect(await invoke('ai:write', input)).toEqual({ text: '@ann yes, go ahead.' });
  expect(graphql.mock.calls.every(([query]) => !/mutation/.test(query))).toBe(true);
  await expect(invoke('ai:write', { ...input, kind: 'email' })).rejects.toThrow('Invalid arguments');
});

it('reads, saves and proposes the writing style', async () => {
  expect(await invoke('writing-style:get')).toEqual(STYLE);
  expect(await invoke('writing-style:learn')).toEqual(STYLE);
  const style = { instructions: 'short', examples: ['LGTM!'] };
  expect(await invoke('writing-style:save', style)).toEqual(style);
  await expect(invoke('writing-style:save', { examples: Array(13).fill('x') })).rejects.toThrow('Invalid arguments');
  expect(writingStyle.save).toHaveBeenCalledOnce();
});
