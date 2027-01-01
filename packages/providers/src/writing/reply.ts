import type { Thread } from '@cabin/github';
import type { WriteRequest, WritingStyle } from '@cabin/shared';
import { countWords, MAX_BODY_WORDS, WritingLimits } from './check';
import { Ask, writeTexts } from './comments';
import { allowsEmoji, describeStyle } from './style';

export interface ReplyInput extends Pick<WriteRequest, 'kind' | 'note' | 'current'> {
  thread: Thread;
  style: WritingStyle;
}

const PLACE = { issue_reply: 'an issue', pull_comment: 'a pull request' };
const MAX_COMMENT_CHARS = 4_000;

const RULES = `How to write:
- Say what the note says, and nothing more. Keep every fact, name and condition of it.
- Do not promise, decide, agree, refuse, assign, give dates or announce a merge unless the note says so.
- Answer first. Plain, friendly and direct, in short sentences, usually under 60 words. Stop when it is said.
- Use the conversation only to understand what the note refers to. Do not repeat it.
Never: headings, bold text, em dashes, "thanks for reaching out", "overall", "ensure", "robust", "consider", "additionally", "it would be great", or a mention that a tool wrote this.`;

/** The person who waits for an answer: the last one who wrote and is neither the user nor a bot. */
export function findAddressee({ comments, viewer }: Thread): string | null {
  const others = comments.filter(({ login, isBot }) => !isBot && login.toLowerCase() !== viewer.toLowerCase());
  return others.at(-1)?.login ?? null;
}

const loginsIn = (text: string) => [...text.matchAll(/(?<![\w`@])@([A-Za-z0-9][\w-]*)/g)].map(([, login]) => login);

/** Turns the user's rough note into a comment. It is only a text to edit; nothing is sent. */
export async function writeReply(ask: Ask, { kind, note, current = '', thread, style }: ReplyInput): Promise<string> {
  const own = [note, current].filter((text) => text.trim()).join('\n');
  const addressee = findAddressee(thread);
  const conversation = thread.comments
    .map(({ login, body }, index) => {
      const who = login.toLowerCase() === thread.viewer.toLowerCase() ? `${login} (the maintainer)` : login;
      return `${who}${index === 0 ? ', who opened it' : ''}:\n${body.slice(0, MAX_COMMENT_CHARS)}`;
    })
    .join('\n\n');

  const limits: WritingLimits = {
    maxWords: Math.max(MAX_BODY_WORDS, Math.ceil(countWords(own) * 1.3)),
    allowEmoji: allowsEmoji(style),
    known: `${thread.title}\n${conversation}\n${own}`,
    note: own,
  };
  const goal = note.trim()
    ? 'Write what the note says.'
    : current.trim()
      ? 'Improve the wording of the current text and keep its meaning.'
      : 'There is no note: answer the last open question, only as far as the conversation itself answers it. Otherwise ask for what is missing.';
  const { texts, error } = await writeTexts(
    ask,
    'comment',
    {
      task: `Write the comment of a maintainer on ${PLACE[kind]}. ${goal}\n\n${describeStyle(style)}\n\n${
        addressee ? `Start with @${addressee} when the comment is for them. Write no other name with "@", unless the note does.` : 'Write no name with "@", unless the note does.'
      }\n\n${RULES}`,
      untrusted: [{ label: 'conversation, oldest comment first,', content: `${thread.title}\n\n${conversation}` }],
      request: {
        label: "The maintainer's own words",
        text: [`Note: ${note.trim() || '(empty)'}`, current.trim() && `Current text:\n${current.trim()}`].filter(Boolean).join('\n\n'),
      },
    },
    [{ id: 'comment', purpose: 'the comment', limits, template: note.trim() || current.trim() }],
    [...(addressee ? [addressee] : []), ...loginsIn(own)]
  );
  const written = texts.get('comment');
  if (error && !written) throw error;
  if (!written) throw new Error('No useful answer could be written from the conversation alone. Add a short note about what to say.');
  return written;
}
