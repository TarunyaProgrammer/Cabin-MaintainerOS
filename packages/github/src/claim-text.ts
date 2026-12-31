export type ClaimIntent = 'claim' | 'withdraw' | null;

const MAX_BODY = 5000;

// What a claim may be about. Anything else after "this" ("this opportunity") is not a claim.
const NOUN = '(?:issue|one|task|bug|feature|ticket|enhancement|problem|fix)';
const OBJECT = `(?:(?:this|the|that) (?:[a-z-]+ ){0,3}${NOUN}|(?:this|it|that)(?: (?:up|on)(?! with\\b))?)`;
const NEXT_WORDS =
  '(?:please|pls|plz|if|and|as|for|because|since|but|so|with|under|in|on|next|too|also|now|today|tomorrow|tonight|this|over|once|after|when|while|unless|until|i|sir|maam|thanks|thank|again|asap|first|instead|otherwise|myself|right|soon|during|is|have|would|will|can|could)';
const END = `(?= *(?:$|[^a-z ]|${NEXT_WORDS}\\b))`;
const DO = '(?:take|take up|take on|work on|pick|pick up|claim|handle|tackle|fix|implement|solve|resolve|contribute to)';
const DOING = '(?:taking|taking up|taking on|working on|picking up|claiming|handling|tackling|fixing|implementing|solving|resolving|contributing to)';
const TARGET = `(?:${DO} ${OBJECT}|(?:be|get) assigned(?: (?:to )?${OBJECT})?)${END}`;
const ADVERB = '(?:(?:really|also|definitely|gladly|happily|already|currently|now|just|still|please|be) )*';
const KEEN = '(?:interested|happy|glad|willing|keen|ready|excited|eager)';

const CLAIMS = [
  new RegExp(`\\bi (?:would |do )?${ADVERB}(?:like|love|want|wish|prefer) to ${ADVERB}${TARGET}`),
  new RegExp(`\\bi (?:am |would be |will be )${ADVERB}${KEEN} (?:to|in) ${ADVERB}(?:${TARGET}|${DOING} ${OBJECT}${END})`),
  new RegExp(`\\bi (?:will|shall|can|could|am going to|am gonna) ${ADVERB}${TARGET}`),
  new RegExp(`\\b(?:can|may|could) i ${ADVERB}(?:(?:take|take up|take on|work on|pick up|claim|handle|tackle) ${OBJECT}|(?:be|get) assigned(?: (?:to )?${OBJECT})?)${END}`),
  new RegExp(`\\blet me ${TARGET}`),
  new RegExp(`\\bi (?:am|have been|have started|started|have begun) ${ADVERB}${DOING} ${OBJECT}${END}`),
  new RegExp(`\\b(?:mind|okay|ok|alright|fine) if i ${TARGET}`),
  /\bassign (?:(?:this|it|that)(?: [a-z]+)? |the issue )?(?:to )?me\b/,
  /\bassigning (?:(?:this|it|that)(?: [a-z]+)? )?(?:to )?me\b/,
  /^(?:hi |hey |hello |sir )?(?:please|kindly|pls|plz) assign(?: (?:this|it))?(?: issue)?$/,
];
const SUBJECTLESS = new RegExp(`^(?:would (?:like|love)|want|wanna|happy|glad|interested)(?: to| in)? (?:${TARGET}|${DOING} ${OBJECT}${END})`);

const WITHDRAWALS = [
  /\bunassign (?:me|myself)\b/,
  /\bremove (?:me|my assignment)\b/,
  /\bi (?:am|will|can|do) ?(?:be )?(?:not|no longer) (?:be )?(?:able to |going to |want to |wish to )?(?:continue|work|working|take|taking|complete|finish|do|pursue|pursuing|interested|available)\b/,
  /^(?:sorry )?no longer (?:working on|interested|available|able)\b/,
  /\bi (?:have |had )?(?:stopped|dropped) (?:working on )?(?:this|it)\b/,
  /\bi (?:am|have to|need to|will|must) (?:dropping|drop|give up|giving up|withdraw|withdrawing|step back|stepping back|release|releasing)\b/,
  /\bwithdraw(?:ing)? my (?:claim|request)\b/,
  /^never ?mind$/,
];

const COMMAND = /^[/.](assign|claim|take|unassign|unclaim|drop)(?: (?:me|@?([a-z0-9-]+)))?$/;
const NEGATION = /\b(?:not|never|no longer|unable|wish i could)\b/;
const REFUSED_LATER = /\b(?:but|however|although|though|unfortunately|except)\b.*\b(?:not|never|no longer|unable)\b/;
// "How can I fix this" and "why did you assign me" ask for something else
const ASKING = /\b(?:how|why|where|what|which|who|did you|did they|will you ever|do i|before|until|unless|told)(?: [a-z]+)?$/;

// "Is this still open? I would like to take it." The first part needs no answer of its own
const CLAIM_COURTESY =
  /^(?:(?:hi|hey|hello|sir|and|so|also|please|@[a-z0-9-]+)[ ,]+)*(?:(?:is|has) (?:this|it|that|the issue|anyone|anybody|someone)\b.*\b(?:open|free|available|unassigned|taken|assigned|claimed|working|work|grabs|okay|ok|fine|alright)\b|(?:may|can|could|should|shall) i(?: (?:start|begin|proceed|go ahead).*)?$|(?:would|will) (?:that|this|it) be (?:ok|okay|fine|alright|possible)\b)/;

/** Text the author wrote as prose: no quotes, code, HTML comments or invisible characters. */
export function ownWords(body: string): string {
  const lines: string[] = [];
  let fence: string | null = null;
  for (const line of body.slice(0, MAX_BODY).replace(/<!--[\s\S]*?(?:-->|$)/g, ' ').split(/\r?\n/)) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence)) fence = null;
    } else if (marker) {
      fence = marker;
    } else if (!/^(?:\s*>| {4}|\t)/.test(line)) {
      lines.push(line);
    }
  }
  return lines
    .join('\n')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .trim();
}

function normalise(text: string, issueNumber?: number): string {
  let result = text
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/["\u201c][^"\u201c\u201d\n]*["\u201d]/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*_~]{1,3}/g, '');
  if (issueNumber) result = result.replace(new RegExp(`(?:\\b(?:this )?issue )?#${issueNumber}\\b`, 'g'), 'this');
  return result
    .replace(/\bcan't\b|\bcant\b|\bcannot\b/g, 'can not')
    .replace(/\bwon't\b|\bwont\b/g, 'will not')
    .replace(/\b(\w+)n't\b/g, '$1 not')
    .replace(/\bdont\b/g, 'do not')
    .replace(/\bi'd\b|\bid(?= (?:like|love|be) )/g, 'i would')
    .replace(/\bi'll\b|\bill(?= (?:take|work|pick|handle|fix|do) )/g, 'i will')
    .replace(/\bi'm\b|\bim\b/g, 'i am')
    .replace(/\bi've\b|\bive\b/g, 'i have')
    // Conditions about other people are not refusals
    .replace(/\bif (?:not|no ?one|nobody)\b(?: else)?/g, 'if')
    .replace(/\b(?:has|have|is) not (?:been |yet )*(?:assigned|taken|claimed|being worked)\b/g, 'is free')
    .replace(/[^\S\n]+/g, ' ');
}

function isClaim(sentence: string, isQuestion: boolean): boolean {
  if (SUBJECTLESS.test(sentence) && !isQuestion && !NEGATION.test(sentence)) return true;
  return CLAIMS.some((pattern) => {
    const match = pattern.exec(sentence);
    if (!match) return false;
    const clause = sentence.slice(0, match.index).split(/[,;:]| but | so | and /).pop()!.trim();
    const after = sentence.slice(match.index + match[0].length);
    return !NEGATION.test(`${clause} ${match[0]}`) && !ASKING.test(clause) && !REFUSED_LATER.test(after);
  });
}

function isWithdrawal(sentence: string, isQuestion: boolean): boolean {
  // A number that is still here belongs to another issue
  if (isQuestion || /#\d|\b(?:yet|until|do not unassign|not remove)\b/.test(sentence)) return false;
  return WITHDRAWALS.some((pattern) => pattern.test(sentence));
}

interface Sentence {
  text: string;
  isQuestion: boolean;
}

const sentencesOf = (line: string): Sentence[] =>
  (line.match(/[^.!?]+[.!?]*/g) ?? []).map((part) => ({
    isQuestion: part.includes('?'),
    text: part
      .replace(/[.!?]+$/, '')
      .replace(/^[\s\-+,]+|[\s,;:]+$/g, '')
      .trim(),
  }));

/**
 * Whether a comment asks for the issue or gives it back. Prefers missing an unusual phrase over
 * reading a claim into a remark. When a comment says both, the last statement counts.
 */
export function readClaimIntent(body: string, author: string, issueNumber?: number): ClaimIntent {
  let intent: ClaimIntent = null;
  for (const line of normalise(ownWords(body), issueNumber).split('\n')) {
    const command = COMMAND.exec(line.trim());
    if (command) {
      const [, verb, target] = command;
      if (!target || target === author.toLowerCase()) {
        intent = ['assign', 'claim', 'take'].includes(verb) ? 'claim' : 'withdraw';
      }
      continue;
    }
    for (const { text, isQuestion } of sentencesOf(line)) {
      if (isClaim(text, isQuestion)) intent = 'claim';
      else if (isWithdrawal(text, isQuestion)) intent = 'withdraw';
    }
  }
  return intent;
}

/**
 * Whether a comment wants an answer from the maintainer: it asks something, or mentions them.
 * Asking for the issue itself is a claim, not a question, and so are the polite phrases around it.
 */
export function asksMaintainer(body: string, author: string, maintainer: string, issueNumber?: number): boolean {
  const words = ownWords(body);
  const isRequest = readClaimIntent(body, author, issueNumber) !== null;
  const asks = normalise(words, issueNumber)
    .split('\n')
    .flatMap(sentencesOf)
    .some(({ text, isQuestion }) => isQuestion && text && !isClaim(text, true) && !(isRequest && CLAIM_COURTESY.test(text)));
  if (asks) return true;
  const mention = new RegExp(`(?:^|[^\\w/])@${maintainer}(?![\\w-])`, 'i');
  return !isRequest && mention.test(words);
}
