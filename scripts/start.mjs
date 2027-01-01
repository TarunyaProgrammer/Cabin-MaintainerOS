#!/usr/bin/env node
// Updates, installs, builds and opens Cabin. Every step is skipped when there is nothing to do.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const HELP = `Usage: npm start [-- options]

  --dev         reload the interface while you edit it (starts the Vite server)
  --no-update   do not look for a newer version on GitHub
  --help        show this text`;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN_NODE = [22, 12];
const MAIN_BRANCH = 'main';
const FETCH_TIMEOUT_MS = 15_000;
const DEV_URL = 'http://localhost:5173';
const DEV_SERVER_TIMEOUT_MS = 20_000;
/** A second Cabin hands over to the open one and ends at once. */
const ALREADY_OPEN_MS = 4_000;
// Packages of one row do not depend on each other
const BUILD_ORDER = [
  ['packages/shared'],
  ['packages/database', 'packages/git', 'packages/github'],
  ['packages/providers', 'packages/workers'],
  ['packages/review-engine'],
  ['apps/desktop', 'packages/ui'],
];
const INSTALL_STAMP = path.join(ROOT, 'node_modules/.cabin-install');
const BUILD_STAMP = path.join(ROOT, 'node_modules/.cabin-build');

const args = process.argv.slice(2);
const isDev = args.includes('--dev');
const run = promisify(execFile);
const children = new Set();

class StartError extends Error {}

const say = (text) => console.log(`  ${text}`);

const git = async (...gitArgs) => (await run('git', gitArgs, { cwd: ROOT })).stdout.trim();

/** Runs a program with its output visible, and resolves with its exit code. */
function start(command, commandArgs, options = {}) {
  const child = spawn(command, commandArgs, { cwd: ROOT, stdio: 'inherit', ...options });
  children.add(child);
  const ended = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code) => {
      children.delete(child);
      resolve(code);
    });
  });
  return { child, ended };
}

function checkNode() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < MIN_NODE[0] || (major === MIN_NODE[0] && minor < MIN_NODE[1])) {
    throw new StartError(`Cabin needs Node ${MIN_NODE.join('.')} or newer. You have ${process.versions.node}.`);
  }
}

/** Fast-forwards a clean main branch. Anything else is the user's work and stays as it is. */
async function update() {
  const branch = await git('rev-parse', '--abbrev-ref', 'HEAD');
  if (branch !== MAIN_BRANCH) return say(`Not updated: you are on the branch "${branch}".`);

  try {
    await run('git', ['fetch', '--quiet', 'origin', MAIN_BRANCH], {
      cwd: ROOT,
      timeout: FETCH_TIMEOUT_MS,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
  } catch {
    return say('Not updated: GitHub could not be reached. Starting the version you have.');
  }

  const [ahead, behind] = (await git('rev-list', '--left-right', '--count', `HEAD...origin/${MAIN_BRANCH}`))
    .split(/\s+/)
    .map(Number);
  if (behind === 0) return say('Up to date.');
  if (ahead > 0) return say(`Not updated: you have ${ahead} local commits that are not on GitHub.`);
  try {
    await git('merge', '--ff-only', '--quiet', `origin/${MAIN_BRANCH}`);
  } catch {
    return say('Not updated: your uncommitted changes touch the same files. Commit or stash them first.');
  }
  say(`Updated: ${behind} new ${behind === 1 ? 'commit' : 'commits'}.`);
}

function filesIn(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

function fingerprint(files) {
  const hash = createHash('sha256').update(process.versions.node);
  for (const file of files.sort()) hash.update(path.relative(ROOT, file)).update('\0').update(readFileSync(file)).update('\0');
  return hash.digest('hex');
}

const isCurrent = (stamp, value) => existsSync(stamp) && readFileSync(stamp, 'utf8') === value;

const packages = BUILD_ORDER.flat().map((name) => path.join(ROOT, name));
const manifests = () => [ROOT, ...packages].map((directory) => path.join(directory, 'package.json'));

async function install() {
  const wanted = fingerprint([path.join(ROOT, 'package-lock.json'), ...manifests()]);
  if (isCurrent(INSTALL_STAMP, wanted)) return say('Packages are installed.');
  say('Installing packages…');
  // "ci" never changes package-lock.json, which would block the next update
  const { ended } = start('npm', ['ci', '--no-fund', '--no-audit', '--loglevel=error']);
  if ((await ended) !== 0) throw new StartError('The packages could not be installed. See the message above.');
  writeFileSync(INSTALL_STAMP, wanted);
}

/** Configuration and sources, but not what the build writes. */
function buildInputs() {
  const configs = packages.flatMap((directory) =>
    readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(json|[cm]?[jt]s|html)$/.test(entry.name))
      .map((entry) => path.join(directory, entry.name))
  );
  return [
    path.join(ROOT, 'tsconfig.json'),
    path.join(ROOT, 'package-lock.json'),
    ...configs,
    ...packages.flatMap((directory) => filesIn(path.join(directory, 'src'))),
  ];
}

const hasOutput = () =>
  packages.every((directory) => existsSync(path.join(directory, 'dist'))) &&
  existsSync(path.join(ROOT, 'packages/ui/dist/index.html'));

async function build() {
  const wanted = fingerprint(buildInputs());
  if (hasOutput() && isCurrent(BUILD_STAMP, wanted)) return say('Nothing to build.');
  say('Building…');
  for (const row of BUILD_ORDER) {
    await Promise.all(
      row.map(async (name) => {
        try {
          await run('npm', ['run', 'build'], { cwd: path.join(ROOT, name), maxBuffer: 20 * 1024 * 1024 });
        } catch (err) {
          throw new StartError(`${name} could not be built.\n\n${err.stdout ?? ''}${err.stderr ?? ''}`);
        }
      })
    );
  }
  writeFileSync(BUILD_STAMP, wanted);
}

const readDevServer = () =>
  fetch(DEV_URL, { signal: AbortSignal.timeout(2_000) }).then((answer) => answer.text(), () => null);

async function startDevServer() {
  const running = await readDevServer();
  if (running?.includes('<title>Cabin')) return say('Using the interface server that is already running.');
  if (running !== null) {
    throw new StartError('Another program uses port 5173. Close it, or start Cabin without --dev.');
  }
  const { ended } = start('npm', ['run', 'dev', '--', '--strictPort'], { cwd: path.join(ROOT, 'packages/ui') });
  let hasEnded = false;
  void ended.catch(() => {}).then(() => (hasEnded = true));
  for (const limit = Date.now() + DEV_SERVER_TIMEOUT_MS; Date.now() < limit && !hasEnded; ) {
    if (await readDevServer()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new StartError('The interface server did not start. See the message above.');
}

async function openApp() {
  say('Opening Cabin. Press Cmd+Q in Cabin or Ctrl+C here to stop it.');
  const openedAt = Date.now();
  const { ended } = start(process.execPath, [path.join(ROOT, 'node_modules/electron/cli.js'), 'dist/main.js'], {
    cwd: path.join(ROOT, 'apps/desktop'),
    env: { ...process.env, CABIN_UI: isDev ? 'dev' : 'built' },
  });
  const code = await ended;
  if (code === 0 && Date.now() - openedAt < ALREADY_OPEN_MS) {
    say('Cabin was already open, so that window came to the front. Quit it with Cmd+Q and start again to use the newest version.');
  }
  return code ?? 0;
}

function stopChildren() {
  children.forEach((child) => child.kill('SIGTERM'));
}

async function main() {
  if (args.includes('--help')) return console.log(HELP);
  const unknown = args.filter((arg) => !['--dev', '--no-update'].includes(arg));
  if (unknown.length > 0) throw new StartError(`Unknown option ${unknown.join(', ')}.\n\n${HELP}`);

  console.log('\nCabin');
  checkNode();
  if (!args.includes('--no-update')) {
    const before = await git('rev-parse', 'HEAD');
    await update();
    if ((await git('rev-parse', 'HEAD')) !== before) {
      // The update may have brought a newer version of this script
      const { ended } = start(process.execPath, [fileURLToPath(import.meta.url), ...args, '--no-update']);
      process.exitCode = (await ended) ?? 0;
      return;
    }
  }
  await install();
  await build();
  if (isDev) await startDevServer();
  process.exitCode = await openApp();
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stopChildren);

main()
  .catch((err) => {
    console.error(`\n${err instanceof StartError ? err.message : err.stack}\n`);
    process.exitCode = 1;
  })
  .finally(stopChildren);
