// Runs the real AI tools on synthetic pull requests and scores the answers. No network besides the tools.
// Usage: npm run eval:review [-- claude|codex|antigravity] [-- fixture-name]
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FIXTURES } from './eval/fixtures.mjs';

const require = createRequire(import.meta.url);
const { parseDiff } = require('../packages/github');
const { AiToolIdSchema } = require('../packages/shared');
const { CliProvider, checkWriting, countWords, EMPTY_STYLE, locateTool, MAX_BODY_WORDS, MAX_FINDING_WORDS } =
  require('../packages/providers');

function makeDiff(before, after) {
  const dir = mkdtempSync(path.join(tmpdir(), 'cabin-eval-'));
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  const write = (files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), text);
    }
  };
  try {
    git('init', '-q');
    write(before);
    git('add', '-A');
    write(after);
    git('add', '-A', '-N');
    return git('diff', '--no-color', '--no-ext-diff');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function toContext({ title, body, author, issues, before, after }) {
  const diff = makeDiff(before, after);
  const head = { ...before, ...after };
  const pick = (paths) => paths.filter((name) => name in head).map((name) => ({ path: name, text: head[name] }));
  return {
    headSha: 'head', diff, incomplete: false, changes: parseDiff(diff), title, body, author, issues,
    files: pick(Object.keys(after)), discussion: [], failedChecks: [], contributing: '',
    paths: Object.keys(head), leftOut: [], readFiles: async (paths) => pick(paths),
  };
}

function score(fixture, context, result, seconds) {
  const findings = [...result.highSeverityFindings, ...result.mediumSeverityFindings, ...result.lowSeverityFindings];
  const matches = (finding, { file, lines: [from, to], text }) =>
    finding.file === file && finding.line >= from && finding.line <= to && text.test(`${finding.description} ${finding.consequence}`);
  const { expect } = fixture;
  const found =
    expect.findings.every((wanted) => findings.some((finding) => matches(finding, wanted))) &&
    (!expect.missing || result.missing.some((point) => expect.missing.test(point)));
  const falseAlarms =
    findings.filter((finding) => !expect.findings.some((wanted) => matches(finding, wanted))).length +
    result.missing.filter((point) => !expect.missing?.test(point)).length;

  const decision = result.estimatedApprovalRecommendation;
  const body = result.comments[decision] ?? result.comments.comment;
  const shared = { title: context.title };
  const problems = [
    ...checkWriting(body, { ...shared, maxWords: MAX_BODY_WORDS, mention: context.author }),
    ...findings.flatMap(({ comment }) => checkWriting(comment, { ...shared, maxWords: MAX_FINDING_WORDS })),
  ];
  return {
    seconds, found, falseAlarms, decision, decisionOk: expect.decision.includes(decision),
    writing: problems.map(({ rule }) => rule), mention: body.startsWith(`@${context.author} `) || body.startsWith(`@${context.author},`),
    words: countWords(body), body, findings,
    missing: result.missing, summary: result.summary,
  };
}

async function run(tool, fixture) {
  const start = Date.now();
  const context = toContext(fixture);
  const logs = [];
  const base = { prNumber: 1, executablePath: await locateTool(tool), onLog: (chunk) => logs.push(chunk) };
  const provider = new CliProvider(tool, { timeoutMs: 180_000 });
  const review = await provider.review({ ...base, context });
  const result = await provider.writeComments({ ...base, context, review, style: EMPTY_STYLE });
  const notes = logs.filter((line) => /left out|Checking again|template|failed/.test(line)).map((line) => line.trim());
  return { ...score(fixture, context, result, Math.round((Date.now() - start) / 1000)), notes };
}

const args = process.argv.slice(2);
const tools = AiToolIdSchema.options.filter((id) => !args.some((arg) => AiToolIdSchema.options.includes(arg)) || args.includes(id));
const fixtures = FIXTURES.filter(({ name }) => !FIXTURES.some((other) => args.includes(other.name)) || args.includes(name));

const rows = await Promise.all(
  tools.flatMap((tool) =>
    fixtures.map(async (fixture) => {
      const outcome = await run(tool, fixture).catch((err) => ({ error: err.message }));
      return { tool, fixture: fixture.name, ...outcome };
    })
  )
);

for (const row of rows) {
  console.log(`\n=== ${row.tool} / ${row.fixture}`);
  if (row.error) {
    console.log(`ERROR ${row.error}`);
    continue;
  }
  console.log(`  SUMMARY ${row.summary}`);
  row.notes.forEach((note) => console.log(`  ${note}`));
  row.missing.forEach((point) => console.log(`  missing: ${point}`));
  row.findings.forEach((f) => console.log(`  ${f.severity} ${f.file}:${f.line} ${f.description} => ${f.consequence}\n    COMMENT ${f.comment}`));
  console.log(`  BODY ${row.body}`);
}
const yes = (value) => (value ? 'yes' : 'NO');
console.log('');
console.table(
  rows.map(({ tool, fixture, error, ...row }) =>
    error
      ? { tool, fixture, found: 'ERROR' }
      : {
          tool, fixture, found: yes(row.found), 'false alarms': row.falseAlarms, decision: `${row.decision}${row.decisionOk ? '' : ' (WRONG)'}`,
          writing: row.writing.join(', ') || 'ok', mention: yes(row.mention), words: row.words, seconds: row.seconds,
        }
  )
);
const passed = rows.filter((row) => !row.error && row.found && row.falseAlarms === 0 && row.decisionOk && row.writing.length === 0 && row.mention);
console.log(`${passed.length} of ${rows.length} passed`);
process.exitCode = passed.length === rows.length ? 0 : 1;
