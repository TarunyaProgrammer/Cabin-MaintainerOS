import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitService, resolveRepoPath } from '../src/index';
import { Fixture, git } from './fixture';

const TOKEN = 'test-token-0123456789';
const BASIC = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');

let fx: Fixture;
let service: GitService;

beforeEach(() => {
  fx = new Fixture();
  service = new GitService(TOKEN, { remoteBaseUrl: fx.remoteBase });
});
afterEach(() => fx.cleanup());

async function rejection(promise: Promise<unknown>): Promise<string> {
  return promise.then(
    () => { throw new Error('expected a rejection'); },
    (err: Error) => `${err.message}\n${err.stack}\n${JSON.stringify(err, Object.getOwnPropertyNames(err))}`
  );
}

describe('checkoutPullRequest', () => {
  it("checks out the contributor's code when the fork branch is called main", async () => {
    await service.cloneRepository('acme', 'app', fx.clone);
    const base = git(fx.work, 'rev-parse', 'HEAD');
    git(fx.clone, 'checkout', 'main');
    fx.commit({ 'app.txt': 'contributor\n' }, 'change');
    const sha = fx.publishPr(7);

    const result = await service.checkoutPullRequest(fx.clone, 7, 'main', sha);

    expect(result).toEqual({ headSha: sha, mergeBase: base });
    expect(fs.readFileSync(path.join(fx.clone, 'app.txt'), 'utf8')).toBe('contributor\n');
    expect(git(fx.clone, 'rev-parse', 'HEAD')).toBe(sha);
    expect(git(fx.clone, 'rev-parse', 'refs/heads/main')).toBe(base);
  });

  it('follows a force push, discards local edits and keeps untracked files', async () => {
    await service.cloneRepository('acme', 'app', fx.clone);
    fx.commit({ 'app.txt': 'first\n' }, 'first');
    await service.checkoutPullRequest(fx.clone, 1, 'main', fx.publishPr(1));
    fs.writeFileSync(path.join(fx.clone, 'app.txt'), 'local edit\n');
    fs.writeFileSync(path.join(fx.clone, 'notes.txt'), 'mine\n');
    git(fx.work, 'reset', '--hard', 'HEAD~1');
    fx.commit({ 'app.txt': 'second\n' }, 'second');

    await service.fetchLatest(fx.clone);
    await service.checkoutPullRequest(fx.clone, 1, 'main', fx.publishPr(1));

    expect(fs.readFileSync(path.join(fx.clone, 'app.txt'), 'utf8')).toBe('second\n');
    expect(fs.readFileSync(path.join(fx.clone, 'notes.txt'), 'utf8')).toBe('mine\n');
  });

  it('throws when the fetched commit is not the one GitHub reported', async () => {
    await service.cloneRepository('acme', 'app', fx.clone);
    const stale = git(fx.work, 'rev-parse', 'HEAD');
    fx.commit({ 'app.txt': 'newer\n' }, 'newer');
    fx.publishPr(2);
    await expect(service.checkoutPullRequest(fx.clone, 2, 'main', stale)).rejects.toThrow(/GitHub reported/);
    expect(fs.existsSync(path.join(fx.clone, 'app.txt'))).toBe(false);
  });

  it('throws when the pull request or target branch does not exist', async () => {
    await service.cloneRepository('acme', 'app', fx.clone);
    await expect(service.checkoutPullRequest(fx.clone, 99, 'main')).rejects.toThrow(/fetch failed/);
    fx.publishPr(1);
    await expect(service.checkoutPullRequest(fx.clone, 1, 'missing')).rejects.toThrow(/fetch failed/);
  });

  it('does not run hooks', async () => {
    await service.cloneRepository('acme', 'app', fx.clone);
    const marker = path.join(fx.root, 'hook-ran');
    fs.mkdirSync(path.join(fx.clone, '.git/hooks'), { recursive: true });
    fs.writeFileSync(path.join(fx.clone, '.git/hooks/post-checkout'), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
    fx.commit({ 'app.txt': 'x\n' }, 'x');
    await service.checkoutPullRequest(fx.clone, 1, 'main', fx.publishPr(1));
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('does not act on an enclosing repository when the folder is not a clone', async () => {
    const inner = path.join(fx.work, 'inner');
    fs.mkdirSync(inner);
    await expect(service.checkoutPullRequest(inner, 1, 'main')).rejects.toThrow(/failed/);
  });
});

describe('token handling', () => {
  it('sends the token as a header and leaves it out of errors, arguments and disk', async () => {
    const seen: (string | undefined)[] = [];
    const server = http.createServer((req, res) => {
      seen.push(req.headers.authorization);
      // Echo it back: git prints server text as "remote: ...".
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end(`denied ${TOKEN} ${BASIC}`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const remote = new GitService(TOKEN, { remoteBaseUrl: url });
      const cloneError = await rejection(remote.cloneRepository('acme', 'app', fx.clone));

      git(fx.root, 'init', fx.clone);
      git(fx.clone, 'remote', 'add', 'origin', `${url}/acme/app.git`);
      const fetchError = await rejection(remote.checkoutPullRequest(fx.clone, 1, 'main'));

      expect(seen.length).toBeGreaterThanOrEqual(2);
      expect(new Set(seen)).toEqual(new Set([`Basic ${BASIC}`]));
      for (const text of [cloneError, fetchError]) {
        expect(text).toContain('denied ***');
        expect(text).not.toContain(TOKEN);
        expect(text).not.toContain(BASIC);
      }
      expect(fs.readFileSync(path.join(fx.clone, '.git/config'), 'utf8')).not.toContain(BASIC);
    } finally {
      server.close();
    }
  });

  it('writes nothing secret into the clone', async () => {
    await service.cloneRepository('acme', 'app', fx.clone);
    await service.checkoutPullRequest(fx.clone, 1, 'main', fx.publishPr(1));
    const found = execFileSync('sh', ['-c', 'grep -rlF -e "$1" -e "$2" "$3" || true', 'sh', TOKEN, BASIC, fx.clone]);
    expect(found.toString()).toBe('');
  });

  it('removes credentials that an earlier version stored in the remote', async () => {
    await service.cloneRepository('acme', 'app', fx.clone);
    // Unreachable on purpose: the cleanup has to happen before the network is used.
    git(fx.clone, 'remote', 'set-url', 'origin', 'https://x-access-token:old-secret@127.0.0.1:1/acme/app.git');
    const error = await rejection(service.fetchLatest(fx.clone));
    expect(error).not.toContain('old-secret');
    expect(git(fx.clone, 'remote', 'get-url', 'origin')).toBe('https://127.0.0.1:1/acme/app.git');
    expect(fs.readFileSync(path.join(fx.clone, '.git/config'), 'utf8')).not.toContain('old-secret');
  });
});

describe('getPullRequestDiff and getCommitLog', () => {
  it('diffs from the merge base, so newer upstream work is not shown', async () => {
    const base = git(fx.work, 'rev-parse', 'HEAD');
    fx.commit({ 'app.txt': 'contributor\n' }, 'subject\n\nbody text\n\nSigned-off-by: Dev <dev@example.com>');
    const sha = fx.publishPr(3);
    git(fx.work, 'checkout', '-B', 'main', base);
    fx.commit({ 'upstream.txt': 'later\n' }, 'upstream work');
    git(fx.work, 'push', fx.bare, 'main');

    await service.cloneRepository('acme', 'app', fx.clone);
    const { mergeBase, headSha } = await service.checkoutPullRequest(fx.clone, 3, 'main', sha);
    const diff = await service.getPullRequestDiff(fx.clone, 3, 'main');
    const log = await service.getCommitLog(fx.clone, mergeBase, headSha);

    expect(diff).toContain('+contributor');
    expect(diff).not.toContain('upstream.txt');
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ hash: sha, parents: [base], author_name: 'Dev', message: 'subject' });
    expect(log[0].body).toContain('Signed-off-by: Dev <dev@example.com>');
  });

  it('rejects instead of returning other commits when the range is unknown', async () => {
    await service.cloneRepository('acme', 'app', fx.clone);
    await expect(service.getCommitLog(fx.clone, 'a'.repeat(40), 'b'.repeat(40))).rejects.toThrow(/log failed/);
    await expect(service.getCommitLog(fx.clone, '--all', 'HEAD')).rejects.toThrow(/Invalid commit SHA/);
  });
});

describe('readFileContent', () => {
  it('reads files and links inside the clone, and nothing outside it', async () => {
    const dir = path.join(fx.root, 'files');
    const outside = path.join(fx.root, 'files-secret');
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'id_rsa'), 'private');
    fs.writeFileSync(path.join(dir, '.git/config'), 'private');
    fs.writeFileSync(path.join(dir, 'README.md'), 'hello');
    fs.symlinkSync('README.md', path.join(dir, 'inside.md'));
    fs.symlinkSync(path.join(outside, 'id_rsa'), path.join(dir, 'link.md'));
    fs.symlinkSync(outside, path.join(dir, 'docs'));
    fs.symlinkSync('.git/config', path.join(dir, 'config.md'));

    expect(await service.readFileContent(dir, 'README.md')).toBe('hello');
    expect(await service.readFileContent(dir, 'inside.md')).toBe('hello');
    for (const bad of [
      'link.md', 'docs/id_rsa', 'config.md', '.git/config', '../files-secret/id_rsa',
      'x/../../files-secret/id_rsa', path.join(outside, 'id_rsa'), 'missing.md', '', 'a\0b', '.',
    ]) {
      expect(await service.readFileContent(dir, bad), bad).toBeNull();
    }
  });
});

describe('validation', () => {
  it('builds paths only from valid GitHub names', () => {
    expect(resolveRepoPath('/repos', 'acme', '.github')).toBe(path.resolve('/repos/acme/.github'));
    for (const owner of ['', '.', '..', '-x', 'a/b', 'a b', 'a\n', '../x', 'a.b']) {
      expect(() => resolveRepoPath('/repos', owner, 'app'), owner).toThrow(/owner/);
    }
    for (const repo of ['', '.', '..', '-x', 'a/b', 'a\\b', 'a;b', 'app\n', '.git']) {
      expect(() => resolveRepoPath('/repos', 'acme', repo), repo).toThrow(/repository/);
    }
  });

  it('rejects bad pull request numbers and branch names before running git', async () => {
    const missing = path.join(fx.root, 'missing');
    for (const n of [0, -1, 1.5, NaN, '1' as unknown as number]) {
      await expect(service.checkoutPullRequest(missing, n, 'main')).rejects.toThrow(/pull request number/);
    }
    for (const branch of [
      '', '-x', '--upload-pack=x', 'a..b', 'a b', 'a:b', 'a~1', 'a^', 'a*', 'a?', 'a[', 'a\\b', '/a', 'a/', 'a//b',
      '.a', 'a/.b', 'a.lock', 'a.lock/b', 'a.', 'a@{1}', 'a\nb', 'HEAD',
    ]) {
      await expect(service.checkoutPullRequest(missing, 1, branch), branch).rejects.toThrow(/branch name/);
      await expect(service.getPullRequestDiff(missing, 1, branch), branch).rejects.toThrow(/branch name/);
    }
    await expect(service.cloneRepository('acme', '..', missing)).rejects.toThrow(/repository/);
  });
});
