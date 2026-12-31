import { constants, promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AI_TOOL_LABELS, AiToolId, AiToolIdSchema, AiToolPaths, AiToolStatus } from '@cabin/shared';
import { excerptEnd } from './output';
import { runCli, searchDirs } from './runner';
import { antigravity } from './tools/antigravity';
import { claude } from './tools/claude';
import { codex } from './tools/codex';
import { CliTool } from './tools/types';

export const TOOLS: Record<AiToolId, CliTool> = { antigravity, codex, claude };

const VERSION_TIMEOUT_MS = 5000;

async function isExecutableFile(file: string): Promise<boolean> {
  if (!path.isAbsolute(file)) return false;
  try {
    if (!(await fs.stat(file)).isFile()) return false;
    await fs.access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Finds the executable of a tool. A custom path is never silently replaced by a detected one. */
export async function locateTool(id: AiToolId, customPath?: string): Promise<string> {
  if (customPath) {
    if (await isExecutableFile(customPath)) return customPath;
    throw new Error(`The custom path "${customPath}" is not an executable file.`);
  }
  const { command } = TOOLS[id];
  for (const dir of searchDirs()) {
    const candidate = path.join(dir, command);
    if (await isExecutableFile(candidate)) return candidate;
  }
  throw new Error(`"${command}" was not found. Install it, or set its path in Settings.`);
}

async function detectTool(id: AiToolId, customPath?: string): Promise<AiToolStatus> {
  const status: AiToolStatus = {
    id,
    label: AI_TOOL_LABELS[id],
    path: null,
    version: null,
    available: false,
    problem: null,
  };
  try {
    status.path = await locateTool(id, customPath);
    const { code, stdout, stderr } = await runCli({
      label: status.label,
      executable: status.path,
      args: ['--version'],
      cwd: os.tmpdir(),
      extraEnv: TOOLS[id].extraEnv,
      timeoutMs: VERSION_TIMEOUT_MS,
    });
    status.version = stdout.match(/\d+\.\d+[\w.-]*/)?.[0] ?? null;
    if (code !== 0 || !status.version) {
      throw new Error(`"--version" did not report a version. ${excerptEnd(stderr || stdout)}`);
    }
    status.available = true;
  } catch (err) {
    status.problem = (err as Error).message;
  }
  return status;
}

export function detectTools(customPaths: AiToolPaths = {}): Promise<AiToolStatus[]> {
  return Promise.all(AiToolIdSchema.options.map((id) => detectTool(id, customPaths[id])));
}
