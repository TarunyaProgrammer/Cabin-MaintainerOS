import { execFile } from 'child_process';
import * as path from 'path';

const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;

export interface GitRunnerOptions {
  token: string;
  remoteBaseUrl: string;
}

export interface GitRunOptions {
  cwd: string;
  /** Only commands that talk to the remote receive the token. */
  authenticated?: boolean;
  /** Exit codes other than 0 that resolve instead of rejecting. */
  allowExitCodes?: number[];
}

/**
 * Runs git directly instead of through simple-git, which refuses both GIT_CONFIG_* variables
 * and core.hooksPath unless its safety checks are disabled.
 */
export class GitRunner {
  private readonly basicCredential: string;

  constructor(private readonly options: GitRunnerOptions) {
    this.basicCredential = options.token
      ? Buffer.from(`x-access-token:${options.token}`).toString('base64')
      : '';
  }

  run(args: string[], { cwd, authenticated = false, allowExitCodes = [] }: GitRunOptions): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(
        'git',
        args,
        { cwd, env: this.buildEnv(cwd, authenticated), maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true },
        (error, stdout, stderr) => {
          if (!error) return resolve(stdout);
          if (typeof error.code === 'number' && allowExitCodes.includes(error.code)) return resolve(stdout);
          // The original error is not attached: it carries the unredacted output.
          reject(new Error(`git ${args[0]} failed: ${this.describe(error, stderr)}`));
        }
      );
    });
  }

  redact(text: string): string {
    let result = text;
    for (const secret of [this.options.token, this.basicCredential]) {
      if (secret) result = result.split(secret).join('***');
    }
    return result.replace(/:\/\/[^/\s@]+@/g, '://***@');
  }

  private describe(error: { code?: unknown }, stderr: string): string {
    if (error.code === 'ENOENT') return 'git is not installed, or the working folder does not exist.';
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'output is larger than 20 MB.';
    return this.redact(stderr.trim()) || `exit code ${String(error.code)}`;
  }

  private buildEnv(cwd: string, authenticated: boolean): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
      // Inherited GIT_DIR, GIT_TRACE_* and similar could redirect git or log the auth header.
      if (!/^GIT_/i.test(key) || /^GIT_(SSL_|EXEC_PATH$)/i.test(key)) env[key] = value;
    }

    const config: [string, string][] = [];
    if (authenticated && this.basicCredential) {
      config.push(
        [`http.${this.options.remoteBaseUrl}/.extraHeader`, `Authorization: Basic ${this.basicCredential}`],
        // A rejected token must not fall back to other credentials stored on this machine.
        ['credential.helper', '']
      );
    }
    config.push(
      ['core.hooksPath', '/dev/null'],
      ['submodule.recurse', 'false'],
      ['fetch.recurseSubmodules', 'false']
    );

    env.GIT_CONFIG_COUNT = String(config.length);
    config.forEach(([key, value], index) => {
      env[`GIT_CONFIG_KEY_${index}`] = key;
      env[`GIT_CONFIG_VALUE_${index}`] = value;
    });
    env.GIT_TERMINAL_PROMPT = '0';
    env.GIT_ASKPASS = '';
    env.GIT_LFS_SKIP_SMUDGE = '1';
    // Without this, a folder that is not a clone would resolve to an enclosing repository.
    env.GIT_CEILING_DIRECTORIES = path.dirname(cwd);
    env.LC_ALL = 'C';
    return env;
  }
}
