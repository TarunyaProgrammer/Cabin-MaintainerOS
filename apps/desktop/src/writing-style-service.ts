import type { CabinDatabase } from '@cabin/database';
import { fetchOwnComments, GitHubService, redactSecrets } from '@cabin/github';
import { checkWriting, countWords, EMPTY_STYLE } from '@cabin/providers';
import { ReviewResult, WritingStyle, WritingStyleSchema } from '@cabin/shared';
import { KeyedLock } from './keyed-lock';

const STYLE_KEY = 'writing-style';
const PROPOSALS_KEY = 'automation-proposals';
const MIN_CHARS = 12;
const MAX_CHARS = 400;
const MAX_EXAMPLES = 12;
const MAX_LIST_ITEMS = 2;
/** Longer comments are often careful write-ups, so short ones are preferred. */
const SHORT_CHARS = 200;
/** Share of the shorter comment's words that the other one has, from which both count as the same. */
const SAME_FROM = 0.75;

type StyleDatabase = Pick<CabinDatabase, 'getDocument' | 'saveDocument' | 'getReviewSessions' | 'getReviewJobs'>;

const LINK = /!?\[([^\]]*)\]\([^)]*\)|<https?:[^>]*>|https?:\/\/\S+|<\/?[a-z][^>]*>/gi;
const LOGIN = /(?<![\w`@])@[A-Za-z0-9][\w-]*(?:\[bot\])?/g;
const BOT_COMMAND = /^\s*(?:\/\w+|@(?:dependabot|coderabbit\w*|renovate|copilot|codex|claude|gemini\S*|github-actions)\b)/i;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/gm;
const REFERENCE_ONLY = /^(?:(?:closes|fixes|solved in|duplicate (?:of|to)|resolved in)\W*)?#?\d*\W*$/i;

const KINDS: [name: string, pattern: RegExp][] = [
  ['assignment', /\bassign(?:ed|ing)?\b|\bgo ahead\b/i],
  ['approval', /\b(?:lgtm|looks good|safe to merge|good to merge|can be merged|approved|awe?some)\b/i],
  ['question', /\?/],
  ['change', /\b(?:please|fix|change|resolve|update|add|remove|sign|use|write|move)\b/i],
];
const kindOf = (text: string) => KINDS.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other';

const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

function isAlike(a: string, b: string): boolean {
  const [first, second] = [wordsOf(a), wordsOf(b)];
  const common = [...first].filter((word) => second.has(word)).length;
  return common / Math.max(1, Math.min(first.size, second.size)) >= SAME_FROM;
}

/** Removes names, links and secrets, so that an example shows only the way of writing. */
export function toExample(comment: string): string {
  return redactSecrets(comment)
    .replace(LINK, (_match, label: string | undefined) => label ?? '')
    .replace(LOGIN, '@name')
    .replace(/\*\*/g, '')
    .replace(/\r/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function showsVoice(example: string): boolean {
  if (example.length < MIN_CHARS || example.length > MAX_CHARS) return false;
  if (/^\s{0,3}#{1,6}\s|^\s*```|^\s*>/m.test(example) || (example.match(LIST_ITEM)?.length ?? 0) > MAX_LIST_ITEMS) return false;
  if (REFERENCE_ONLY.test(example) || countWords(example.replace(/@name/g, '')) < 2) return false;
  // Typical phrases mean that a tool wrote it, also outside of Cabin. In a short remark one can be the user's own
  const phrases = checkWriting(example, { maxWords: MAX_CHARS }).filter(({ rule }) => rule === 'phrase' || rule === 'severity');
  return phrases.length < (example.length > SHORT_CHARS ? 1 : 2);
}

/** Picks up to 12 different kinds of comments, newest first within each kind. */
export function pickExamples(comments: string[], generated: string[]): string[] {
  const written = generated.map(toExample).filter(Boolean);
  const kept: string[] = [];
  for (const comment of comments) {
    if (BOT_COMMAND.test(comment)) continue;
    const example = toExample(comment);
    if (!showsVoice(example)) continue;
    if ([...kept, ...written].some((other) => isAlike(other, example) || (other.length > 40 && example.startsWith(other)))) continue;
    kept.push(example);
  }
  kept.sort((a, b) => Number(a.length > SHORT_CHARS) - Number(b.length > SHORT_CHARS));
  const groups = new Map<string, string[]>();
  for (const example of kept) groups.set(kindOf(example), [...(groups.get(kindOf(example)) ?? []), example]);
  const picked: string[] = [];
  for (let round = 0; picked.length < Math.min(MAX_EXAMPLES, kept.length); round++) {
    for (const group of groups.values()) if (group[round] && picked.length < MAX_EXAMPLES) picked.push(group[round]);
  }
  return picked;
}

function textsOf(result: ReviewResult | null): string[] {
  if (!result) return [];
  const findings = [result.highSeverityFindings, result.mediumSeverityFindings, result.lowSeverityFindings].flatMap((list) => list ?? []);
  return [...Object.values(result.comments ?? {}), ...findings.flatMap(({ comment }) => comment ?? [])];
}

/** Keeps how the user writes. A saved style changes only when the user saves another one. */
export class WritingStyleService {
  private lock = new KeyedLock();

  constructor(
    private db: StyleDatabase,
    /** Null when no token is saved. */
    private getClient: () => Promise<GitHubService['client'] | null>
  ) {}

  async get(): Promise<WritingStyle> {
    return (await this.read()) ?? EMPTY_STYLE;
  }

  async save(style: WritingStyle): Promise<WritingStyle> {
    await this.db.saveDocument(STYLE_KEY, style);
    return style;
  }

  /** A proposal from the user's own comments on GitHub. It is not saved. */
  async learn(): Promise<WritingStyle> {
    const client = await this.getClient();
    if (!client) throw new Error('No GitHub token is saved. Add one in Settings.');
    const [comments, generated, { instructions }] = await Promise.all([
      fetchOwnComments(client),
      this.readGenerated(),
      this.get(),
    ]);
    return { instructions, examples: pickExamples(comments, generated) };
  }

  /** The saved style. The first time, it is learned from GitHub. Never rejects. */
  getForWriting(): Promise<WritingStyle> {
    return this.lock.run(STYLE_KEY, async () => {
      try {
        const saved = await this.read();
        if (saved) return saved;
        const learned = await this.learn();
        // The user may have saved one in the meantime
        return (await this.read()) ?? (await this.save(learned));
      } catch (err: any) {
        console.warn('[Writing] The writing style could not be learned:', redactSecrets(String(err?.message || err)));
        return EMPTY_STYLE;
      }
    });
  }

  private async read(): Promise<WritingStyle | null> {
    const parsed = WritingStyleSchema.safeParse(await this.db.getDocument(STYLE_KEY));
    return parsed.success ? parsed.data : null;
  }

  /** Texts that Cabin wrote. The user may have posted them, but they do not show the user's voice. */
  private async readGenerated(): Promise<string[]> {
    const [sessions, jobs, automation] = await Promise.all([
      this.db.getReviewSessions(),
      this.db.getReviewJobs(),
      this.db.getDocument<{ proposals: { status: string; effect: { type: string; body?: string } }[] }>(PROPOSALS_KEY),
    ]);
    return [
      ...sessions.flatMap(({ reviewResult, aiSummary }) => (reviewResult ? [aiSummary, ...textsOf(reviewResult)] : [])),
      ...jobs.flatMap(({ result }) => textsOf(result)),
      ...(automation?.proposals ?? []).flatMap(({ effect }) => effect.body ?? []),
    ];
  }
}
