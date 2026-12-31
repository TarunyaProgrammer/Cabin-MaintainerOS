import { spawn } from 'child_process';
import { promises as fs, rmSync } from 'fs';
import * as os from 'os';
import * as path from 'path';

export const DEFAULT_TIMEOUT_MS = 6 * 60 * 1000;
export const MAX_OUTPUT_CHARS = 1024 * 1024;

const MAX_STDERR_CHARS = 64 * 1024;
const ALLOWED_ENV = new Set(['HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TERM', 'TMPDIR']);

export interface CliCall {
  /** Name used in error messages. */
  label: string;
  executable: string;
  args: string[];
  stdin?: string;
  cwd: string;
  /** Variables this tool needs on top of the shared allowlist. */
  extraEnv?: readonly string[];
  timeoutMs: number;
  signal?: AbortSignal;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

export interface CliExit {
  code: number | null;
  signal: string | null;
  stdout: string;
  /** Only the end, where CLIs report what went wrong. */
  stderr: string;
}

const running = new Set<() => void>();
const tempDirs = new Set<string>();

/** Kills every running tool at once. For app shutdown, when nothing can be awaited any more. */
export function stopAllRuns(): void {
  running.forEach((kill) => kill());
  running.clear();
  tempDirs.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  tempDirs.clear();
}

/** Absolute PATH entries plus common install locations, since apps started from Finder get a short PATH. */
export function searchDirs(): string[] {
  const inherited = (process.env.PATH ?? '').split(path.delimiter).filter((dir) => path.isAbsolute(dir));
  const common = [path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  return [...new Set([...inherited, ...common])];
}

export async function withTempDir<T>(use: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cabin-ai-'));
  tempDirs.add(dir);
  try {
    return await use(dir);
  } finally {
    tempDirs.delete(dir);
    await fs.rm(dir, { recursive: true, force: true }).catch((err: Error) => {
      console.warn(`[AI] Could not remove temporary directory ${dir}: ${err.message}`);
    });
  }
}

/** Runs a CLI without a shell. Resolves on any exit code; rejects on timeout, cancel, flood or a failed start. */
export function runCli(call: CliCall): Promise<CliExit> {
  const { label, executable, args, stdin, cwd, extraEnv, timeoutMs, signal, onStdout, onStderr } = call;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(`${label} was cancelled.`));
      return;
    }

    const ownGroup = process.platform !== 'win32';
    const child = spawn(executable, args, {
      cwd,
      env: buildChildEnv(executable, extraEnv),
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: ownGroup, // own process group, so a kill also reaches the CLI's children
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const kill = () => {
      try {
        if (ownGroup && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };

    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      running.delete(kill);
      signal?.removeEventListener('abort', cancel);
      finish();
    };

    const abort = (message: string) => settle(() => {
      kill();
      reject(new Error(message));
    });
    const cancel = () => abort(`${label} was cancelled.`);

    const timer = setTimeout(
      () => abort(`${label} timed out after ${timeoutMs / 1000} seconds and was stopped.`),
      timeoutMs
    );
    running.add(kill);
    signal?.addEventListener('abort', cancel);

    child.stdin.on('error', () => {}); // a CLI may exit without reading its input; its exit code tells why
    child.stdin.end(stdin ?? '');

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk: string) => {
      if (settled) return;
      if (stdout.length + chunk.length > MAX_OUTPUT_CHARS) {
        abort(`${label} produced more than ${MAX_OUTPUT_CHARS} characters of output and was stopped.`);
        return;
      }
      stdout += chunk;
      onStdout?.(chunk);
    });

    let stderrLogged = 0;
    child.stderr.on('data', (chunk: string) => {
      if (settled) return;
      stderr = (stderr + chunk).slice(-MAX_STDERR_CHARS);
      if (stderrLogged >= MAX_STDERR_CHARS) return;
      const kept = chunk.slice(0, MAX_STDERR_CHARS - stderrLogged);
      stderrLogged += kept.length;
      onStderr?.(kept);
    });

    child.on('error', (err) => settle(() => {
      reject(new Error(`Could not start ${label} at "${executable}": ${err.message}`));
    }));
    child.on('close', (code, exitSignal) => settle(() => {
      resolve({ code, signal: exitSignal, stdout, stderr });
    }));
  });
}

function buildChildEnv(executable: string, extraEnv: readonly string[] = []): NodeJS.ProcessEnv {
  const inherited = Object.entries(process.env).filter(
    ([key]) => ALLOWED_ENV.has(key) || key.startsWith('LC_') || extraEnv.includes(key)
  );
  // A CLI can be a script whose interpreter sits beside it
  const dirs = new Set([...searchDirs(), path.dirname(executable)]);
  return { ...Object.fromEntries(inherited), PATH: [...dirs].join(path.delimiter) };
}
