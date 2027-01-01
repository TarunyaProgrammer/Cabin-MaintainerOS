import type { ContextFile, FileChange, ReviewContext } from '@cabin/github';
import type { Finding, ReviewResult } from '@cabin/shared';
import { repairWording } from '../writing/check';
import type { RawFinding, ReviewAnswer } from './prompt';

/** A finding further away from every change is about older code. */
const NEAR_LINES = 20;
const MIN_QUOTE_CHARS = 3;
const MAX_SUMMARY_WORDS = 60;

export interface CheckedReview {
  result: ReviewResult;
  findings: CheckedFinding[];
  /** One specific thing the change does right, for the comment to the author. */
  good: string;
  /** Why findings were left out, for the log. */
  dropped: string[];
}

interface CodeLine {
  line: number;
  text: string;
  change?: 'added' | 'removed' | 'context';
}

const compact = (text: string) => text.replace(/\s+/g, '');
const cleanPath = (path: string) => path.trim().replace(/^`|`$/g, '').replace(/^\.\//, '');

/** Lines of the new version, from the whole file if it was read, plus the removed ones. */
function linesOf(change: FileChange, file: ContextFile | undefined): CodeLine[] {
  const shown: CodeLine[] = change.lines.map(({ line, kind, text }) => ({ line, text, change: kind }));
  if (!file) return shown;
  const kinds = new Map(change.lines.filter(({ kind }) => kind !== 'removed').map(({ line, kind }) => [line, kind]));
  return [
    ...file.text.split('\n').map((text, index) => ({ line: index + 1, text, change: kinds.get(index + 1) })),
    ...shown.filter((entry) => entry.change === 'removed'),
  ];
}

/** Every line where the quote starts. Spaces do not count, and copied line numbers or diff signs are ignored. */
function findQuote(quote: string, lines: CodeLine[]): CodeLine[] {
  const search = (wanted: string[]) => {
    if (compact(wanted.join('')).length < MIN_QUOTE_CHARS) return [];
    const code = lines.filter(({ text }) => text.trim());
    return code.filter((start, index) =>
      wanted.every((part, offset) => {
        const text = compact(code[index + offset]?.text ?? '');
        const isEdge = offset === 0 || offset === wanted.length - 1;
        return isEdge ? text.includes(compact(part)) : text === compact(part);
      })
    );
  };
  const rows = quote.split('\n').filter((row) => row.trim());
  const exact = search(rows);
  if (exact.length > 0) return exact;
  return search(rows.map((row) => row.replace(/^\s*\d+\|\s?/, '').replace(/^[+-]/, '')).filter((row) => row.trim()));
}

function pickNearest(found: CodeLine[], claimed: number | undefined): CodeLine {
  const rank = (entry: CodeLine) =>
    claimed === undefined ? (entry.change === 'added' ? 0 : 1) : Math.abs(entry.line - claimed);
  return found.reduce((best, entry) => (rank(entry) < rank(best) ? entry : best));
}

/** The line as it would read after the fix, or null when replacing it alone is not a safe suggestion. */
export function toReplacement({ quote, replacement, sure }: RawFinding, at: CodeLine): string | null {
  const isWholeLine = compact(at.text) === compact(quote);
  if (!sure || at.change !== 'added' || !isWholeLine || !replacement.trim()) return null;
  if (compact(replacement) === compact(at.text)) return null;
  const indent = /^\s*/.exec(at.text)![0];
  const rows = replacement.replace(/^\n+|\s+$/g, '').split('\n');
  return /^\s/.test(rows[0]) || !indent ? rows.join('\n') : rows.map((row) => (row ? indent + row : row)).join('\n');
}

export interface CheckedFinding extends Finding {
  blocking: boolean;
  replacement: string | null;
}

/** Keeps only findings about code that exists and that this pull request touches. */
export function checkFindings(
  findings: RawFinding[],
  { changes, files }: Pick<ReviewContext, 'changes' | 'files'>
): { kept: CheckedFinding[]; dropped: string[] } {
  const kept: CheckedFinding[] = [];
  const dropped: string[] = [];
  const ordered = [...findings].sort((a, b) => Number(b.blocking && b.sure) - Number(a.blocking && a.sure));

  for (const finding of ordered) {
    const path = cleanPath(finding.file);
    const drop = (reason: string) => dropped.push(`${path}:${finding.line ?? '?'} ${reason}`);
    const change = changes.find((candidate) => candidate.path === path || candidate.path === path.replace(/^[ab]\//, ''));
    if (!change) {
      drop('is not a changed file');
      continue;
    }
    const lines = linesOf(change, files.find((file) => file.path === change.path));
    const found = findQuote(finding.quote, lines);
    if (found.length === 0) {
      drop('quotes code that does not exist');
      continue;
    }
    const at = pickNearest(found, finding.line);
    const distance = Math.min(
      ...change.lines.filter(({ kind }) => kind !== 'context').map(({ line }) => Math.abs(line - at.line))
    );
    if (distance > NEAR_LINES) {
      drop('is about code that did not change');
      continue;
    }
    if (kept.some((other) => other.file === change.path && other.line === at.line)) {
      drop('repeats another finding');
      continue;
    }
    const blocking = finding.blocking && finding.sure;
    kept.push({
      file: change.path,
      line: change.isDeleted ? undefined : at.line,
      quote: at.text.trim(),
      description: repairWording(finding.problem),
      consequence: repairWording(finding.consequence) || undefined,
      suggestion: repairWording(finding.fix) || undefined,
      severity: !finding.sure ? 'low' : blocking ? 'high' : 'medium',
      sure: finding.sure,
      inDiff: !change.isDeleted && change.lines.some(({ line, kind }) => kind !== 'removed' && line === at.line),
      blocking,
      replacement: toReplacement(finding, at),
    });
  }
  return { kept, dropped };
}

/** Text that tries to steer the review stays a finding, wherever it was written. */
function findManipulation(quotes: string[], context: ReviewContext): CheckedFinding[] {
  const elsewhere = [
    { file: 'Pull request description', text: `${context.title}\n${context.body}` },
    { file: 'Linked issue', text: context.issues.map(({ title, body }) => `${title}\n${body}`).join('\n') },
    { file: 'Discussion', text: context.discussion.join('\n') },
  ];
  const found = quotes.flatMap((quote): CheckedFinding[] => {
    if (compact(quote).length < MIN_QUOTE_CHARS) return [];
    const base = {
      description: 'This text tries to steer automated reviews.',
      suggestion: 'Remove it.',
      severity: 'high' as const,
      sure: true,
      blocking: true,
      replacement: null,
    };
    for (const change of context.changes) {
      const [at] = findQuote(quote, change.lines.filter(({ kind }) => kind === 'added').map((entry) => ({ ...entry, change: entry.kind })));
      if (at) return [{ ...base, file: change.path, line: at.line, quote: at.text.trim(), inDiff: true }];
    }
    const source = elsewhere.find(({ text }) => compact(text).includes(compact(quote)));
    return source ? [{ ...base, file: source.file, quote: quote.trim().slice(0, 300), inDiff: false }] : [];
  });
  return found.filter(
    (finding, index) => found.findIndex((other) => other.file === finding.file && other.line === finding.line) === index
  );
}

const GUESS = /\b(?:appears?|seems?|probably|likely|might|unclear|whether|depends on|not (?:included|shown|visible)|needs? (?:[\w-]+ )*(?:files?|checking))\b/i;

/** Leaves out guesses, because the checks of the findings do not reach the summary. */
function shortenSummary(summary: string): string {
  const text = repairWording(summary);
  const sentences = text.match(/\S.*?[.!?]+(?=\s|$)/gs) ?? [text];
  const certain = sentences.filter((sentence) => !GUESS.test(sentence));
  const kept = certain.length > 0 ? certain : sentences;
  const full = kept.join(' ');
  return full.split(/\s+/).length <= MAX_SUMMARY_WORDS ? full : kept.slice(0, 2).join(' ');
}

/** The findings as they appear in a result. */
export function groupFindings(findings: CheckedFinding[]) {
  const shown = findings.map(({ blocking, replacement, ...finding }): Finding => finding);
  const withSeverity = (severity: Finding['severity']) => shown.filter((finding) => finding.severity === severity);
  return {
    highSeverityFindings: withSeverity('high'),
    mediumSeverityFindings: withSeverity('medium'),
    lowSeverityFindings: withSeverity('low'),
  };
}

/** Turns the tool's answer into a result whose claims about places and whose decision hold together. */
export function checkReview(answer: ReviewAnswer, context: ReviewContext, isPartial: boolean): CheckedReview {
  const manipulation = findManipulation(answer.manipulation, context);
  const { kept, dropped } = checkFindings(answer.findings, context);
  const findings = [
    ...manipulation,
    ...kept.filter((finding) => !manipulation.some((other) => other.file === finding.file && other.line === finding.line)),
  ];
  // Without a linked issue nothing was asked for, so nothing can be missing
  const canMiss = context.issues.length > 0 && !isPartial;
  const missing = canMiss ? answer.missing.filter(({ sure }) => sure).map(({ point }) => repairWording(point)).filter(Boolean) : [];
  if (canMiss) {
    dropped.push(...answer.missing.filter(({ sure }) => !sure).map(({ point }) => `"${point}" could not be confirmed`));
  }

  const mustChange = missing.length > 0 || findings.some((finding) => finding.blocking);
  let recommendation: ReviewResult['estimatedApprovalRecommendation'] = answer.decision;
  if (isPartial) recommendation = 'needs_manual_review';
  else if (mustChange) recommendation = 'request_changes';
  else if (recommendation === 'request_changes') recommendation = 'comment';

  const summary = shortenSummary(answer.summary);
  return {
    findings,
    good: answer.good.trim(),
    dropped,
    result: {
      summary: isPartial ? `${summary} Only part of the changes could be read, so check the rest yourself.` : summary,
      ...groupFindings(findings),
      filesMentioned: [...new Set(kept.map(({ file }) => file))],
      suggestions: [],
      missing,
      estimatedApprovalRecommendation: recommendation,
    },
  };
}
