import * as fs from 'fs';
import * as path from 'path';
import { GitRunner } from './runner';
import { assertBranchName, assertCommitSha, assertPrNumber, assertRepoIdentity } from './validation';

export { resolveRepoPath } from './validation';

const DEFAULT_REMOTE_BASE_URL = 'https://github.com';
const MAX_READ_BYTES = 5 * 1024 * 1024;

export interface GitServiceOptions {
  /** Overridden in tests only. */
  remoteBaseUrl?: string;
}

export interface CommitLogEntry {
  hash: string;
  parents: string[];
  author_name: string;
  author_email: string;
  /** Subject line. */
  message: string;
  /** Full raw message, including the subject and trailers. */
  body: string;
}

export interface CheckoutResult {
  headSha: string;
  mergeBase: string;
}

export class GitService {
  private readonly remoteBaseUrl: string;
  private readonly git: GitRunner;

  constructor(token: string, options: GitServiceOptions = {}) {
    this.remoteBaseUrl = (options.remoteBaseUrl ?? DEFAULT_REMOTE_BASE_URL).replace(/\/+$/, '');
    this.git = new GitRunner({ token, remoteBaseUrl: this.remoteBaseUrl });
  }

  async cloneRepository(owner: string, repoName: string, localPath: string): Promise<void> {
    assertRepoIdentity(owner, repoName);
    const parentDir = path.dirname(path.resolve(localPath));
    fs.mkdirSync(parentDir, { recursive: true });
    await this.git.run(
      [
        'clone',
        '--no-checkout',
        '--no-recurse-submodules',
        '--',
        `${this.remoteBaseUrl}/${owner}/${repoName}.git`,
        path.resolve(localPath),
      ],
      { cwd: parentDir, authenticated: true }
    );
  }

  async fetchLatest(localPath: string): Promise<void> {
    await this.removeStoredCredentials(localPath);
    await this.git.run(['fetch', '--prune', '--no-recurse-submodules', 'origin'], {
      cwd: localPath,
      authenticated: true,
    });
  }

  /**
   * Checks out the exact pull request head, detached. The contributor's branch name is never used:
   * a fork branch called `main` would otherwise collide with ours.
   */
  async checkoutPullRequest(
    localPath: string,
    prNumber: number,
    targetBranch: string,
    expectedHeadSha?: string
  ): Promise<CheckoutResult> {
    assertPrNumber(prNumber);
    assertBranchName(targetBranch);
    if (expectedHeadSha !== undefined) assertCommitSha(expectedHeadSha);

    await this.removeStoredCredentials(localPath);

    const prRef = this.pullRequestRef(prNumber);
    const targetRef = this.targetRef(targetBranch);
    await this.git.run(
      [
        'fetch',
        '--no-tags',
        '--no-recurse-submodules',
        'origin',
        `+refs/pull/${prNumber}/head:${prRef}`,
        `+refs/heads/${targetBranch}:${targetRef}`,
      ],
      { cwd: localPath, authenticated: true }
    );

    const headSha = await this.resolveCommit(localPath, prRef);
    if (expectedHeadSha !== undefined && headSha !== expectedHeadSha.toLowerCase()) {
      throw new Error(
        `Pull request #${prNumber} head is ${headSha}, but GitHub reported ${expectedHeadSha}. ` +
          'It may have just been updated; prepare the review again.'
      );
    }

    const mergeBase = (
      await this.git.run(['merge-base', targetRef, headSha], { cwd: localPath, allowExitCodes: [1] })
    ).trim();
    if (!mergeBase) {
      throw new Error(`Pull request #${prNumber} shares no history with ${targetBranch}.`);
    }

    await this.git.run(['checkout', '--force', '--detach', '--no-recurse-submodules', headSha], { cwd: localPath });
    return { headSha, mergeBase };
  }

  async getPullRequestDiff(localPath: string, prNumber: number, targetBranch: string): Promise<string> {
    assertPrNumber(prNumber);
    assertBranchName(targetBranch);
    return this.git.run(
      [
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        '--submodule=short',
        '--src-prefix=a/',
        '--dst-prefix=b/',
        `${this.targetRef(targetBranch)}...${this.pullRequestRef(prNumber)}`,
        '--',
      ],
      { cwd: localPath }
    );
  }

  /** Commits in mergeBase..headSha, newest first, merge commits included. */
  async getCommitLog(localPath: string, mergeBase: string, headSha: string): Promise<CommitLogEntry[]> {
    assertCommitSha(mergeBase);
    assertCommitSha(headSha);
    const output = await this.git.run(
      [
        'log',
        '--no-show-signature',
        '--no-color',
        '--encoding=UTF-8',
        '--format=tformat:%H%x00%P%x00%an%x00%ae%x00%B%x00',
        `${mergeBase}..${headSha}`,
        '--',
      ],
      { cwd: localPath }
    );

    const fields = output.split('\0');
    const commits: CommitLogEntry[] = [];
    for (let i = 0; i + 4 < fields.length; i += 5) {
      const body = fields[i + 4];
      commits.push({
        hash: fields[i].trim(),
        parents: fields[i + 1].split(' ').filter(Boolean),
        author_name: fields[i + 2],
        author_email: fields[i + 3],
        message: body.split('\n', 1)[0],
        body,
      });
    }
    return commits;
  }

  /** Returns null for missing files and for any path that leaves the clone, directly or by symlink. */
  async readFileContent(localPath: string, relativeFilePath: string): Promise<string | null> {
    if (
      !relativeFilePath ||
      relativeFilePath.includes('\0') ||
      path.isAbsolute(relativeFilePath) ||
      relativeFilePath.split(/[\\/]/).includes('..')
    ) {
      return null;
    }
    try {
      const root = fs.realpathSync.native(localPath);
      const realPath = fs.realpathSync.native(path.join(root, relativeFilePath));
      const relative = path.relative(root, realPath);
      const [firstSegment] = relative.split(path.sep);
      if (path.isAbsolute(relative) || firstSegment === '..' || firstSegment.toLowerCase() === '.git') return null;

      const stats = fs.statSync(realPath);
      if (!stats.isFile() || stats.size > MAX_READ_BYTES) return null;
      return fs.readFileSync(realPath, 'utf8');
    } catch {
      return null;
    }
  }

  private pullRequestRef(prNumber: number): string {
    return `refs/cabin/pr/${prNumber}`;
  }

  private targetRef(targetBranch: string): string {
    return `refs/remotes/origin/${targetBranch}`;
  }

  private async resolveCommit(localPath: string, ref: string): Promise<string> {
    const output = await this.git.run(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], {
      cwd: localPath,
    });
    return output.trim();
  }

  /** Earlier versions cloned with the token inside the remote URL. */
  private async removeStoredCredentials(localPath: string): Promise<void> {
    for (const key of ['remote.origin.url', 'remote.origin.pushurl']) {
      const output = await this.git.run(['config', '--local', '--get-all', key], {
        cwd: localPath,
        allowExitCodes: [1],
      });
      const urls = output.split('\n').filter(Boolean);
      const plainUrls = urls.map((url) => url.replace(/^(https?:\/\/)[^/]*@/i, '$1'));
      if (plainUrls.some((url, index) => url !== urls[index])) {
        await this.git.run(['config', '--local', '--replace-all', key, plainUrls[0]], { cwd: localPath });
      }
    }
  }
}
