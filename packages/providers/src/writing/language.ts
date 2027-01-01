/** For every prompt whose answer people read. */
export const PLAIN_LANGUAGE = `Write plain, simple English the way one developer talks to another. Short sentences. No headings, bold text, em dashes or filler such as "ensure", "robust", "overall" or "it is worth noting".`;

interface Phrase {
  pattern: RegExp;
  /** How the phrase is named when a rewrite is asked for. */
  name: string;
  /** Replacement that keeps the sentence correct. Without one only a rewrite helps. */
  repair?: string;
}

const START = '(?<=^|[.!?:]\\s+|\\n\\s*(?:[-*]\\s+)?)';
const opener = (words: string, name: string): Phrase => ({
  pattern: new RegExp(`${START}(?:${words}),?\\s+`, 'gi'),
  name,
  repair: '',
});

/**
 * Wording that marks a text as machine written. Applied to prose only, never to code. Keep each
 * pattern so narrow that it cannot match a technical statement such as "the overall count is wrong".
 */
export const BANNED_PHRASES: Phrase[] = [
  {
    pattern: /(?:thanks|thank you)(?: so much| a lot| very much)? for (?:the|this|your|opening|submitting|creating|raising)\b[^.!?\n]*?\b(?:pull request|pr|contribution|submission|work|effort)s?\b[^.!?\n]*[.!]*\s*/gi,
    name: 'thanks for the pull request',
    repair: '',
  },
  { pattern: /here(?:'s| is| are) (?:a|the|my|some) (?:\w+ )?(?:summary|overview|breakdown|review|feedback)\b[^.!?\n]*[.:!]*\s*/gi, name: 'here is a summary', repair: '' },
  { pattern: /\b(?:great|excellent|fantastic|amazing|nice|solid) (?:work|job|addition|contribution)\b(?: (?:on|with) (?:this|the)[^.!?,\n]*)?[.!,]*\s*/gi, name: 'great work', repair: '' },
  opener('overall|in summary|to summarize|in conclusion|in general', 'overall'),
  opener('additionally|furthermore|moreover', 'additionally'),
  opener("i (?:noticed|observed|see|found) that|it(?:'s| is) worth (?:noting|mentioning) that|please note that|note that|it seems that|it appears that", 'I noticed that'),
  { pattern: /\bit (?:would|might|could) be (?:great|nice|good|better|helpful|beneficial|ideal|worth)\b/gi, name: 'it would be great' },
  { pattern: /\b(?:you (?:may|might) want to|i(?:'d| would) (?:suggest|recommend))\b/gi, name: 'you might want to' },
  { pattern: /\bconsider(?:ing)?\b(?= (?:\w+ing|the|a|an|using)\b)/gi, name: 'consider' },
  { pattern: /\bplease ensure(?: that)?\b/gi, name: 'ensure', repair: 'please make sure' },
  { pattern: /\bensur(?:e|es|ing)\b/gi, name: 'ensure' },
  { pattern: /\brobust(?:ness|ly)?\b/gi, name: 'robust' },
  { pattern: /\b(?:seamless(?:ly)?|comprehensive(?:ly)?|leverag(?:e|es|ing)|utili[sz](?:e|es|ing)|delv(?:e|es|ing)|streamlin(?:e|es|ed|ing))\b/gi, name: 'seamless, comprehensive, leverage' },
  { pattern: /\b(?:best practices?|code quality|maintainability|overall quality)\b/gi, name: 'best practices' },
  { pattern: /\bin order to\b/gi, name: 'in order to', repair: 'to' },
  { pattern: /\bas an ai\b|\b(?:this|the) (?:automated|ai) review\b/gi, name: 'as an AI' },
  { pattern: /\b(?:this|the|your) (?:pr|pull request) (?:introduces|adds|implements|updates|aims to|refactors|addresses)\b/gi, name: 'this pull request adds' },
];

export const SEVERITY_WORDS =
  /\b(?:critical|high|medium|low|minor|major)[- ](?:severity|priority|risk)\b|\bseverity\b|(?:^|\n)\s*(?:[-*]\s*)?(?:critical|major|minor|nit|nitpick|blocking|blocker|high|medium|low)\s*:/i;
