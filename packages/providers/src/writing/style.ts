import type { WritingStyle } from '@cabin/shared';
import { hasEmoji } from './check';

/** Used until the user's own comments are known. */
const DEFAULT_EXAMPLES = [
  '@name, looks good. Just update the branch and this can be merged.',
  '@name the fix is right, but `total` is still wrong when the list is empty. Please handle that case and add a test for it.',
  '@name, please resolve the conflict in `package.json` first.',
];

export const EMPTY_STYLE: WritingStyle = { instructions: '', examples: [] };

export const allowsEmoji = ({ instructions, examples }: WritingStyle): boolean =>
  examples.some(hasEmoji) || /^(?!.*\b(?:no|without|never|avoid)\b).*\b(?:emojis?|smileys?|smilies)\b/i.test(instructions);

/** The part of a prompt that shows how the user writes. */
export function describeStyle({ instructions, examples }: WritingStyle): string {
  const shown = examples.length > 0 ? examples : DEFAULT_EXAMPLES;
  return [
    'Comments this maintainer wrote. Copy their tone and length, not their content. "@name" stands for a person:',
    ...shown.map((example) => `- ${JSON.stringify(example)}`),
    instructions.trim() && `The maintainer's own wishes, which come first:\n${instructions.trim()}`,
  ]
    .filter(Boolean)
    .join('\n');
}
