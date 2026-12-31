import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { detectTools, locateTool } from '../src/index';

let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'cabin-detect-'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('PATH', '/usr/bin:/bin');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(home, { recursive: true, force: true });
});

async function writeTool(file: string, body: string, mode = 0o755): Promise<string> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `#!/bin/sh\n${body}\n`);
  await fs.chmod(file, mode);
  return file;
}

const detect = async (id: string, paths = {}) => (await detectTools(paths)).find((tool) => tool.id === id)!;

it('finds tools in ~/.local/bin although PATH is short, and reads their version', async () => {
  const file = await writeTool(path.join(home, '.local/bin/codex'), 'echo "codex-cli 0.172.0"');
  expect(await detect('codex')).toEqual({
    id: 'codex', label: 'Codex', path: file, version: '0.172.0', available: true, problem: null,
  });
});

it('prefers PATH, ignores its relative entries, directories and non-executables', async () => {
  const inPath = await writeTool(path.join(home, 'bin/claude'), 'echo 2');
  await writeTool(path.join(home, '.local/bin/claude'), 'echo 1');
  await writeTool(path.join(home, 'plain/claude'), 'echo 3', 0o644);
  await fs.mkdir(path.join(home, 'dir/claude'), { recursive: true });
  vi.stubEnv('PATH', ['.', 'bin', `${home}/plain`, `${home}/dir`, `${home}/bin`].join(':'));
  expect(await locateTool('claude')).toBe(inPath);
});

it('uses a custom path, and never replaces a bad one silently', async () => {
  await writeTool(path.join(home, '.local/bin/agy'), 'echo 1.1.3');
  const custom = await writeTool(path.join(home, 'custom tool'), 'echo 9.9.9');
  expect(await detect('antigravity', { antigravity: custom })).toMatchObject({ path: custom, version: '9.9.9' });
  for (const bad of [path.join(home, 'missing'), home, 'agy']) {
    expect(await detect('antigravity', { antigravity: bad })).toMatchObject({
      available: false, path: null, problem: expect.stringContaining('not an executable file'),
    });
  }
});

it('reports a tool that fails or hangs', async () => {
  await writeTool(path.join(home, '.local/bin/codex'), 'echo broken >&2; exit 1');
  await writeTool(path.join(home, '.local/bin/claude'), 'sleep 60');
  const [codex, claude] = await Promise.all([detect('codex'), detect('claude')]);
  expect(codex).toMatchObject({ available: false, problem: expect.stringContaining('broken') });
  expect(claude).toMatchObject({ available: false, problem: expect.stringContaining('timed out after 5 seconds') });
}, 15000);
