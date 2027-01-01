import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => Promise<any>>(),
  structured: vi.fn(),
  created: vi.fn(),
}));
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, fn: any) => mocks.handlers.set(channel, fn) } }));
vi.mock('@cabin/providers', async (original) => ({
  ...(await original<object>()),
  locateTool: async (id: string) => `/bin/${id}`,
  CliProvider: class {
    constructor(tool: string) {
      mocks.created(tool);
    }
    async structured(request: any) {
      return request.schema.parse(await mocks.structured(request));
    }
  },
}));

import { registerIssueHandlers } from '../src/ipc/issues';

const ref = { owner: 'me', repo: 'app', number: 1 };
const invoke = (channel: string, ...args: unknown[]) => mocks.handlers.get(channel)!({}, ...args);
const issues = {
  get: vi.fn(), refresh: vi.fn(), getDetail: vi.fn(), getOptions: vi.fn(), change: vi.fn(), create: vi.fn(),
};
const graphql = vi.fn();
let aiTool: string | null;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  aiTool = 'claude';
  issues.get.mockResolvedValue({ items: [{ ...ref, title: 'Crash' }, { ...ref, repo: 'other', number: 5, title: 'Else' }] });
  issues.getOptions.mockResolvedValue({ labels: [{ name: 'bug', color: '0' }], milestones: [], assignable: [] });
  graphql.mockResolvedValue({ repository: { folder: { entries: [{ name: 'bug.yml', object: { text: 'FORM' } }] } } });
  registerIssueHandlers({
    issues,
    settings: { getAiSettings: async () => ({ aiTool, aiToolPaths: {} }) },
    getGitHub: async () => ({ client: { graphql } }),
    isTrustedSender: () => true,
  } as any);
});

it('rejects invalid arguments', async () => {
  const bad: [string, ...unknown[]][] = [
    ['issues:refresh', 'yes'],
    ['issues:detail', { ...ref, number: 0 }],
    ['issues:options', 'me', '..'],
    ['issues:change', [], { type: 'reopen' }],
    ['issues:change', [ref], { type: 'comment', body: '  ' }],
    ['issues:change', [ref], { type: 'delete' }],
    ['issues:create', { ...ref, title: ' ', body: '', labels: [], milestone: null }],
    ['issues:draft', { owner: 'me', repo: 'app', note: ' ' }],
    ['issues:draft', { owner: 'me', repo: 'app', note: 'x', tool: 'other' }],
  ];
  for (const [channel, ...args] of bad) await expect(invoke(channel, ...args)).rejects.toThrow('Invalid arguments');
  expect(issues.change).not.toHaveBeenCalled();
});

it('passes changes on with their defaults', async () => {
  issues.change.mockResolvedValue([{ ref, ok: true, message: '' }]);
  await invoke('issues:change', [ref], { type: 'assign', login: 'ann' });
  expect(issues.change).toHaveBeenCalledWith([ref], { type: 'assign', login: 'ann', overrideLimit: false });
});

describe('draft', () => {
  const answer = { title: 'T', body: 'B', labels: ['BUG', 'invented'], similar: [1, 5, 99] };
  const draft = (extra = {}) => invoke('issues:draft', { owner: 'me', repo: 'app', note: 'it crashes', ...extra });

  it('keeps only labels and issues of this repository that exist', async () => {
    mocks.structured.mockResolvedValue(answer);
    expect(await draft()).toEqual({
      draft: { title: 'T', body: 'B', labels: ['bug'] },
      similar: [{ number: 1, title: 'Crash' }],
    });
    const { prompt } = mocks.structured.mock.calls[0][0];
    expect(prompt.request.text).toBe('it crashes');
    expect(prompt.untrusted.map((part: any) => part.content)).toEqual(['bug', 'FORM', '#1 Crash']);
    expect(issues.create).not.toHaveBeenCalled();
  });

  it('works without templates, and with another tool', async () => {
    graphql.mockRejectedValue(new Error('down'));
    mocks.structured.mockResolvedValue(answer);
    expect((await draft({ tool: 'codex' })).draft.title).toBe('T');
    expect(mocks.created).toHaveBeenCalledWith('codex');
  });

  it('rejects an invalid answer, and does nothing while AI is off', async () => {
    mocks.structured.mockResolvedValue({ ...answer, title: '' });
    await expect(draft()).rejects.toThrow();
    aiTool = null;
    mocks.structured.mockClear();
    await expect(draft()).rejects.toThrow('AI is off');
    expect(mocks.structured).not.toHaveBeenCalled();
  });
});
