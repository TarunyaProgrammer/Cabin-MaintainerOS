import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.com',
  GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
};

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, env: { ...process.env, ...IDENTITY }, encoding: 'utf8', stdio: 'pipe' }).trim();
}

/** A bare "GitHub" at <root>/remote/acme/app.git, plus a working copy used to push to it. */
export class Fixture {
  readonly root = fs.mkdtempSync(path.join(os.tmpdir(), 'cabin-git-'));
  readonly remoteBase = path.join(this.root, 'remote');
  readonly bare = path.join(this.remoteBase, 'acme', 'app.git');
  readonly work = path.join(this.root, 'work');
  readonly clone = path.join(this.root, 'repos', 'acme', 'app');

  constructor() {
    fs.mkdirSync(this.bare, { recursive: true });
    fs.mkdirSync(this.work);
    git(this.bare, 'init', '--bare', '-b', 'main');
    git(this.work, 'init', '-b', 'main');
    this.commit({ 'app.txt': 'upstream\n' }, 'initial');
    git(this.work, 'push', this.bare, 'main');
  }

  commit(files: Record<string, string>, message: string): string {
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(this.work, name), content);
    git(this.work, 'add', '-A');
    git(this.work, 'commit', '--allow-empty', '-m', message);
    return git(this.work, 'rev-parse', 'HEAD');
  }

  /** Publishes the working copy's HEAD the way GitHub exposes a pull request. */
  publishPr(prNumber: number): string {
    git(this.work, 'push', '--force', this.bare, `HEAD:refs/pull/${prNumber}/head`);
    return git(this.work, 'rev-parse', 'HEAD');
  }

  cleanup(): void {
    fs.rmSync(this.root, { recursive: true, force: true });
  }
}
