import { BANNED_PHRASES, SEVERITY_WORDS } from './language';
import { defuseMentions, isFenced, mapProse, proseOf, splitCode } from './prose';

export const MAX_BODY_WORDS = 80;
export const MAX_FINDING_WORDS = 45;
const MAX_LIST_ITEMS = 5;
/** One name in code per so many words; more is hard to read. */
const WORDS_PER_NAME = 7;
const FREE_NAMES = 3;
const MIN_TITLE_WORDS = 4;

export interface WritingLimits {
  maxWords: number;
  /** Login the text must address first. Omit it when nobody has to be addressed. */
  mention?: string;
  /** Login that the text must not address, because it is one of several comments to the same person. */
  skipMention?: string;
  /** Title of the pull request, which the text must not repeat. */
  title?: string;
  allowEmoji?: boolean;
  /** Findings and code. Files and names in backticks must occur in it. */
  known?: string;
  /** Points the text must not leave out. */
  mustName?: string[];
  /** True for the text of an approval, which has to say that it is one. */
  approves?: boolean;
  /** What the user wrote. Promises and links are allowed only when it has them. */
  note?: string;
}

export interface WritingProblem {
  rule:
    | 'empty'
    | 'too_long'
    | 'phrase'
    | 'heading'
    | 'bold'
    | 'dash'
    | 'emoji'
    | 'severity'
    | 'title'
    | 'list'
    | 'unknown_reference'
    | 'link'
    | 'promise'
    | 'mention'
    | 'names'
    | 'incomplete'
    | 'approval';
  /** What to change, as an instruction for the rewrite. */
  message: string;
  /** Such a text must not be shown when a rewrite did not help. */
  serious: boolean;
}

const DASH = /\s*—\s*|\s+–\s+|(?<=\w)\s--\s(?=\w)/g;
const EMOJI = /(?!\p{Emoji_Component})\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*/gu;
const HEADING = /^ {0,3}#{1,6}\s+\S/m;
const LABEL_LINE = /^[A-Z][\w ]{2,24}:\s*$/m;
const BOLD = /\*\*(?=\S)([^*\n]+)\*\*|__(?=\S)([^_\n]+)__/g;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/gm;
const LINK = /https?:\/\/|\bwww\.|\]\(|<\/?[a-z][^>\n]*>/i;
const PROMISE = /\b(?:i|we)(?:'ll| will| are going to| am going to|'m going to|'re going to)\b/i;
const FILE_PATH = /(?<![\w/.@-])(?:[\w.@-]+\/)+[\w.-]+\.\w{1,6}\b/g;

const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const compact = (text: string) => text.replace(/\s+/g, '');

export const countWords = (text: string): number =>
  splitCode(text)
    .filter(({ text: part, isCode }) => !(isCode && isFenced(part)))
    .map(({ text: part, isCode }) => (isCode ? 'code' : part))
    .join('')
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

export const hasEmoji = (text: string): boolean => proseOf(text).search(EMOJI) !== -1;

const repeatsTitle = (prose: string, title: string): boolean => {
  const words = normalize(title.replace(/^\w+(?:\([^)]*\))?!?:\s*/, ''));
  return words.split(' ').length >= MIN_TITLE_WORDS && normalize(prose).includes(words);
};

const capitalize = (text: string) => text.replace(/^\s*[a-z]/, (start) => start.toUpperCase());

/** Names in the text that occur nowhere in the code or the findings, so they are probably invented. */
function findUnknownReferences(text: string, known: string): string[] {
  const source = compact(known);
  const spans = splitCode(text)
    .filter(({ text: part, isCode }) => isCode && !isFenced(part))
    .map(({ text: part }) => part.replace(/^`+|`+$/g, '').trim());
  const isKnown = (span: string) =>
    source.includes(compact(span)) ||
    (span.match(/[\p{L}_$][\p{L}\p{N}_$]{2,}/gu) ?? []).every((name) => source.includes(name));
  const paths = proseOf(text).match(FILE_PATH) ?? [];
  return [...new Set([...spans.filter((span) => !isKnown(span)), ...paths.filter((path) => !source.includes(path))])];
}

const stemsOf = (text: string) => new Set((text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).map((word) => word.slice(0, 5)));

/** A point counts as named when half of its words occur. A test is asked for so often that the word itself must. */
function isNamed(point: string, text: string): boolean {
  const wanted = [...stemsOf(point)];
  const present = stemsOf(text);
  if (/\btests?\b/i.test(point) && !/\btest/i.test(text)) return false;
  return wanted.filter((stem) => present.has(stem)).length >= wanted.length / 2;
}

const APPROVAL = /\b(?:merg\w+|lgtm|looks? (?:good|fine|right)|approv\w+|good to go|go(?:es)? in|nothing to change|ship it)\b/i;

const NOT_YET = /\bbefore\b[^.!?]*\b(?:merg\w+|goes? in)|\b(?:can't|cannot|can not|not ready to) (?:be )?merge|\bneeds? (?:a fix|changes)\b/i;

/** What keeps a text from reading like a person wrote it, or from being true. Empty when it is fine. */
export function checkWriting(text: string, limits: WritingLimits): WritingProblem[] {
  const problems: WritingProblem[] = [];
  const add = (rule: WritingProblem['rule'], message: string, serious = false) => problems.push({ rule, message, serious });
  const prose = proseOf(text);
  const { maxWords, mention, title, allowEmoji, known, note, mustName = [], approves } = limits;

  const words = countWords(text);
  if (words === 0) add('empty', 'The text is empty.', true);
  if (words > maxWords) add('too_long', `It has ${words} words. Use at most ${maxWords}.`, words > maxWords * 1.5);
  for (const { pattern, name } of BANNED_PHRASES) {
    const found = prose.match(pattern)?.[0].trim();
    if (found) add('phrase', `Do not write "${found}" or similar (${name}).`);
  }
  if (HEADING.test(prose) || LABEL_LINE.test(prose)) add('heading', 'Leave out headings and label lines.', true);
  if (prose.search(BOLD) !== -1) add('bold', 'Leave out bold text.');
  if (prose.search(DASH) !== -1) add('dash', 'Do not use dashes between parts of a sentence.');
  if (!allowEmoji && hasEmoji(text)) add('emoji', 'Leave out emoji.');
  if (SEVERITY_WORDS.test(prose)) add('severity', 'Leave out severity words and labels.');
  if (title && repeatsTitle(prose, title)) add('title', 'Do not repeat the title of the pull request.');
  if ((prose.match(LIST_ITEM)?.length ?? 0) > MAX_LIST_ITEMS) add('list', `Use at most ${MAX_LIST_ITEMS} list items.`);
  if (known !== undefined) {
    const unknown = findUnknownReferences(text, `${known}\n${note ?? ''}`);
    if (unknown.length > 0) {
      add('unknown_reference', `These do not exist in the code: ${unknown.join(', ')}. Name only what the findings name.`, true);
    }
  }
  if (LINK.test(prose) && !LINK.test(note ?? '')) add('link', 'Leave out links and HTML.', true);
  if (note !== undefined && PROMISE.test(prose) && !PROMISE.test(note)) {
    add('promise', 'Do not promise anything that the note does not say.', true);
  }
  const names = splitCode(text).filter((part) => part.isCode && !isFenced(part.text)).length;
  if (names > FREE_NAMES && names > words / WORDS_PER_NAME) {
    add('names', `It has ${names} names in backticks, which is hard to read. Keep the ones that matter and say the rest in words.`);
  }
  for (const point of mustName) if (!isNamed(point, text)) add('incomplete', `It leaves this out: ${point}`);
  if (approves && (!APPROVAL.test(prose) || NOT_YET.test(prose))) {
    add('approval', 'This approves: say that it can be merged now. A leftover point can follow later.', NOT_YET.test(prose));
  }
  if (mention && !text.startsWith(`@${mention}`)) add('mention', `Start with @${mention}.`);
  return problems;
}

/** Fixes that cannot change what a text says. */
export function repairWording(text: string, { allowEmoji = false }: { allowEmoji?: boolean } = {}): string {
  const repaired = mapProse(text, (part) => {
    let prose = part.replace(DASH, ' - ').replace(BOLD, '$1$2');
    if (!allowEmoji) prose = prose.replace(new RegExp(`\\s*${EMOJI.source}`, 'gu'), '');
    for (const { pattern, repair } of BANNED_PHRASES) {
      if (repair === undefined) continue;
      prose = prose.replace(pattern, (match, ...args) => {
        const offset = args.find((arg) => typeof arg === 'number') as number;
        if (repair) return /^\p{Lu}/u.test(match) ? capitalize(repair) : repair;
        // Removing words from the middle of a sentence could turn its meaning around
        const isSentenceStart = /(?:^|[.!?:]\s+|\n\s*(?:[-*]\s+)?)$/.test(prose.slice(0, offset));
        return isSentenceStart ? '\u0000' : match;
      });
      prose = prose.replace(/\u0000+\s*(\p{Ll}?)/gu, (_match, next: string) => next.toUpperCase());
    }
    return prose;
  });
  return repaired.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Repairs the wording and makes the text address `mention`, and nobody else outside of `alsoAllowed`. */
export function finishText(
  text: string,
  { mention, skipMention, known = '', allowEmoji }: WritingLimits,
  alsoAllowed: string[] = []
): string {
  const login = mention ?? skipMention;
  const opening = login ? new RegExp(`^\\s*@?${login}(?![\\w-])(\\s*[,:]?\\s*)`, 'i').exec(text) : null;
  const rest = repairWording(opening ? text.slice(opening[0].length) : text, { allowEmoji });
  const defused = defuseMentions(rest, [...(mention ? [mention] : []), ...alsoAllowed], known);
  if (!mention) return capitalize(defused);
  const separator = opening && /\S/.test(opening[1]) ? `${opening[1].trim()} ` : ' ';
  return defused ? `@${mention}${opening?.[1].includes('\n') ? `${separator.trim()}\n\n` : separator}${defused}` : '';
}
