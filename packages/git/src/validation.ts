import * as path from 'path';

const OWNER_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,99}$/;
const REPO_PATTERN = /^[A-Za-z0-9._][A-Za-z0-9._-]{0,99}$/;
const SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

export function assertRepoIdentity(owner: string, repo: string): void {
  if (typeof owner !== 'string' || !OWNER_PATTERN.test(owner)) {
    throw new Error('Invalid GitHub owner name.');
  }
  if (
    typeof repo !== 'string' ||
    !REPO_PATTERN.test(repo) ||
    repo === '.' ||
    repo === '..' ||
    /\.git$/i.test(repo)
  ) {
    throw new Error('Invalid GitHub repository name.');
  }
}

export function assertPrNumber(prNumber: number): void {
  if (!Number.isSafeInteger(prNumber) || prNumber <= 0) {
    throw new Error('Invalid pull request number.');
  }
}

export function assertCommitSha(sha: string): void {
  if (typeof sha !== 'string' || !SHA_PATTERN.test(sha)) {
    throw new Error('Invalid commit SHA.');
  }
}

/** Same rules as `git check-ref-format --branch`, without shell or `@{-1}` expansion. */
export function assertBranchName(branch: string): void {
  const valid =
    typeof branch === 'string' &&
    branch.length > 0 &&
    branch.length <= 255 &&
    branch !== 'HEAD' &&
    !branch.startsWith('-') &&
    !branch.endsWith('.') &&
    !branch.includes('..') &&
    !branch.includes('@{') &&
    !/[\x00-\x20\x7f~^:?*[\\]/.test(branch) &&
    branch.split('/').every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'));
  if (!valid) throw new Error('Invalid target branch name.');
}

export function resolveRepoPath(reposRootDir: string, owner: string, repo: string): string {
  assertRepoIdentity(owner, repo);
  return path.join(path.resolve(reposRootDir), owner, repo);
}
