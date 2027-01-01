import type { ReviewContext } from '@cabin/github';
import type { ReviewResult, WritingStyle } from '@cabin/shared';
import { z } from 'zod';
import { listOf, strictObject, text } from '../output';
import type { StructuredPromptInput } from '../prompts';
import { CheckedFinding, CheckedReview, groupFindings } from '../review/check';
import {
  checkWriting,
  countWords,
  finishText,
  MAX_BODY_WORDS,
  MAX_FINDING_WORDS,
  WritingLimits,
  WritingProblem,
} from './check';
import { allowsEmoji, describeStyle } from './style';

/** Asks the tool for one JSON answer. */
export type Ask = <T>(request: {
  noun: string;
  prompt: StructuredPromptInput;
  schema: z.ZodType<T>;
  jsonSchema: object;
}) => Promise<T>;

type Decision = keyof NonNullable<ReviewResult['comments']>;

/** One text to write. */
interface Slot {
  id: string;
  /** What the text is for, as told to the tool. */
  purpose: string;
  limits: WritingLimits;
  /** Plain text from the findings, for when the tool writes nothing usable. */
  template: string;
}

const TextsSchema = z.object({ texts: z.array(z.object({ id: z.string(), text: z.string() })).max(200) });
const TEXTS_SHAPE = '{"texts": [{"id": "...", "text": "..."}]}';

const textsJsonSchema = (ids: string[]) =>
  strictObject({ texts: listOf(strictObject({ id: { type: 'string', enum: ids }, text })) });

const RULES = `How to write:
- Say what happens and what to change, with the real names from the findings. Put code and file names in backticks.
- Plain, friendly and direct, in short sentences with one idea each. Stop when it is said.
- Name at most three things in backticks per text. Say the rest in words.
- Say what is good only when it is specific, in half a sentence.
- Use only facts from the findings. Invent no files, names, tests or reasons. Never claim that you ran or tested something.
- When a finding is not sure, ask instead of claiming.
Never: explain the change back to its author, repeat the title of the pull request, thank for the pull request, headings, bold text, links, em dashes, severity words, "overall", "ensure", "robust", "consider", "additionally", "I noticed that", "it would be great", lists of small things, "@" before anyone but the author, or a mention that a tool wrote this.`;

const BODY_RULES = `Each body is a complete comment of 2 to 4 short sentences, under 60 words, that stands on its own. Name what matters most. The other findings get their own comments on their lines, so do not list them all.`;

const PURPOSES: Record<Decision, string> = {
  approve: 'body of an approval. The maintainer decided to merge, so say that it can be merged. Mention at most one leftover point, or none.',
  request_changes: 'body when changes are requested. Name every finding with mustFix and every missing point, and say what has to change.',
  comment: 'body of a comment without a verdict. The same main points, or that there is nothing to change.',
};

const sentence = (value: string) => {
  const line = value.trim().replace(/\s+/g, ' ');
  return line && !/[.!?`)]$/.test(line) ? `${line}.` : line;
};

/** As many whole sentences as fit. */
function limitWords(value: string, maxWords: number): string {
  if (countWords(value) <= maxWords) return value;
  const sentences = value.match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]*\s*/g) ?? [value];
  let kept = '';
  for (const next of sentences) {
    if (kept && countWords(kept + next) > maxWords) break;
    kept += next;
  }
  const words = kept.trim().split(/\s+/);
  return words.length <= maxWords ? kept.trim() : `${words.slice(0, maxWords - 1).join(' ')} ...`;
}

function findingTemplate({ description, suggestion = '' }: CheckedFinding): string {
  return limitWords([description, suggestion].map(sentence).filter(Boolean).join(' '), MAX_FINDING_WORDS);
}

const shortPoint = (finding: CheckedFinding) =>
  finding.suggestion && countWords(finding.suggestion) < countWords(finding.description)
    ? `\`${finding.file}\`: ${sentence(finding.suggestion)}`
    : `\`${finding.file}\`: ${sentence(finding.description)}`;

function bodyTemplate(decision: Decision, { findings, result }: CheckedReview): string {
  if (decision === 'approve') return 'looks good to me, this can be merged.';
  const sure = findings.filter((finding) => finding.sure);
  const important = sure.some((finding) => finding.blocking) ? sure.filter((finding) => finding.blocking) : sure;
  const points = [...important.map(shortPoint), ...result.missing.map((point) => `Still missing: ${sentence(point)}`)];
  if (points.length === 0) return 'nothing to change from my side.';
  const intro = decision === 'request_changes' ? 'please fix this before it can be merged' : 'please have a look at this';
  let left = MAX_BODY_WORDS - 15;
  const shown = points.slice(0, 5).filter((point, index) => {
    left -= countWords(point);
    return index === 0 || left >= 0;
  });
  if (shown.length === 1) return `${intro}. ${limitWords(shown[0], MAX_BODY_WORDS - 15)}`;
  return `${intro}:\n${shown.map((point) => `- ${point}`).join('\n')}`;
}

/** A block that GitHub can apply with one click. Written by code, so it always replaces exactly the quoted line. */
export function suggestionBlock(replacement: string): string {
  const longest = Math.max(2, ...(replacement.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}suggestion\n${replacement}\n${fence}`;
}

const weight = (problems: WritingProblem[]) => problems.reduce((sum, { serious }) => sum + (serious ? 10 : 1), 0);

/** Writes, checks, asks once for a better version of the texts with problems, and falls back to templates. */
export async function writeTexts(
  ask: Ask,
  noun: string,
  prompt: Omit<StructuredPromptInput, 'shape'>,
  slots: Slot[],
  alsoAllowed: string[] = []
): Promise<{ texts: Map<string, string>; error: Error | null }> {
  const best = new Map<string, { text: string; problems: WritingProblem[] }>();
  const write = async (task: string, wanted: Slot[]) => {
    const { texts } = await ask({
      noun,
      prompt: { ...prompt, task, shape: TEXTS_SHAPE },
      schema: TextsSchema,
      jsonSchema: textsJsonSchema(wanted.map(({ id }) => id)),
    });
    for (const slot of wanted) {
      const answer = texts.find(({ id }) => id === slot.id)?.text;
      if (!answer) continue;
      const finished = finishText(answer, slot.limits, alsoAllowed);
      const problems = checkWriting(finished, slot.limits);
      const previous = best.get(slot.id);
      if (!previous || weight(problems) < weight(previous.problems)) best.set(slot.id, { text: finished, problems });
    }
  };

  let error: Error | null = null;
  try {
    const list = slots.map(({ id, purpose }) => `- "${id}": ${purpose}`).join('\n');
    await write(`${prompt.task}\n\nWrite these texts:\n${list}`, slots);
    const weak = slots.filter(({ id }) => best.get(id)?.problems.length !== 0);
    if (weak.length > 0) {
      const complaints = weak.map(({ id, purpose }) => {
        const { text: draft, problems } = best.get(id) ?? { text: '', problems: [] };
        const changes = problems.map(({ message }) => message).join(' ') || 'It is missing.';
        return `- "${id}": ${purpose}\n  Draft: ${JSON.stringify(draft)}\n  Problems: ${changes}`;
      });
      await write(`${prompt.task}\n\nRewrite only these drafts, so that their problems are gone:\n${complaints.join('\n')}`, weak);
    }
  } catch (err) {
    error = err as Error;
  }

  const texts = new Map<string, string>();
  for (const { id, limits, template } of slots) {
    const written = best.get(id);
    const isUsable = written && !written.problems.some(({ serious }) => serious);
    texts.set(id, isUsable ? written.text : finishText(template, limits, alsoAllowed));
  }
  return { texts, error };
}

export interface CommentsInput {
  context: ReviewContext;
  review: CheckedReview;
  style: WritingStyle;
}

/** Everything the texts may name: the code, the findings and what the issue asks for. */
function knownText({ context, review }: Omit<CommentsInput, 'style'>): string {
  return [
    context.diff,
    ...context.files.map((file) => file.text),
    ...context.paths,
    context.title,
    context.body,
    ...context.issues.map((issue) => `${issue.title}\n${issue.body}`),
    ...review.findings.flatMap((finding) => [finding.description, finding.consequence, finding.suggestion, finding.quote]),
    ...review.result.missing,
  ].join('\n');
}

/** Adds a comment for each finding and each possible decision. Rejects never: a problem is returned as `error`. */
export async function writeReviewComments(
  ask: Ask,
  { context, review, style }: CommentsInput
): Promise<{ result: ReviewResult; error: Error | null }> {
  const { findings, result, good } = review;
  const mention = context.author ?? undefined;
  const shared = { known: knownText({ context, review }), allowEmoji: allowsEmoji(style), title: context.title };
  const bodyLimits: WritingLimits = { ...shared, mention, maxWords: MAX_BODY_WORDS };
  const canRequest = result.missing.length > 0 || findings.length > 0;
  // With nothing to change there is no honest text for requesting changes, so the user writes it
  const decisions = (['approve', 'request_changes', 'comment'] as const).filter((id) => id !== 'request_changes' || canRequest);

  const slots: Slot[] = [
    ...decisions.map((id) => ({
      id,
      purpose: PURPOSES[id],
      limits: { ...bodyLimits, approves: id === 'approve', mustName: id === 'request_changes' ? result.missing : [] },
      template: bodyTemplate(id, review),
    })),
    ...findings.map((finding, index) => ({
      id: `finding-${index}`,
      purpose: `comment on the line of finding ${index}, 1 or 2 sentences, without the author's name: first what goes wrong and when, then what to do. Ask for nothing the code already does.`,
      limits: { ...shared, maxWords: MAX_FINDING_WORDS, skipMention: mention },
      template: findingTemplate(finding),
    })),
  ];

  const facts = {
    good,
    missing: result.missing,
    findings: findings.map((finding, index) => ({
      finding: index,
      file: finding.file,
      line: finding.line,
      code: finding.quote,
      problem: finding.description,
      consequence: finding.consequence,
      fix: finding.suggestion,
      mustFix: finding.blocking,
      sure: finding.sure,
    })),
  };
  const addressing = mention
    ? `Every body starts with @${mention}, exactly like this.`
    : 'Address nobody by name, because the author is not a person who can answer.';
  const { texts, error } = await writeTexts(
    ask,
    'comment',
    {
      task: `Write what the maintainer of a repository says to the author of a pull request, from findings that were already checked.\n\n${describeStyle(style)}\n\n${BODY_RULES} ${addressing}\n\n${RULES}`,
      untrusted: [{ label: 'list of findings, which quotes the code of the contributor,', content: JSON.stringify(facts, null, 1) }],
      request: { label: 'Request', text: 'Write the texts.' },
    },
    slots
  );

  const withComments = findings.map((finding, index): CheckedFinding => {
    const comment = texts.get(`finding-${index}`)!;
    const canSuggest = finding.inDiff && finding.replacement !== null;
    return { ...finding, comment: canSuggest ? `${comment}\n\n${suggestionBlock(finding.replacement!)}` : comment };
  });
  return {
    result: {
      ...result,
      ...groupFindings(withComments),
      comments: {
        approve: texts.get('approve')!,
        request_changes: texts.get('request_changes') ?? '',
        comment: texts.get('comment')!,
      },
    },
    error,
  };
}
