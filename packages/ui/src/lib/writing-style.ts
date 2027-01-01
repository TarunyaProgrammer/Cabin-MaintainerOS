import type { WritingStyle } from '@cabin/shared';

// Repeats the limits of @cabin/shared, because the UI imports only types from that package.
export const MAX_INSTRUCTIONS_LENGTH = 1_000;
export const MAX_EXAMPLE_LENGTH = 500;

/** Without examples that were emptied while editing. */
export const cleanStyle = ({ instructions, examples }: WritingStyle): WritingStyle => ({
  instructions: instructions.trim(),
  examples: examples.map((example) => example.trim()).filter(Boolean),
});

/** The user's own words stay; only the examples are replaced. */
export const applyProposal = (current: WritingStyle, proposal: WritingStyle): WritingStyle => ({
  instructions: current.instructions.trim() ? current.instructions : proposal.instructions,
  examples: proposal.examples,
});

export const sameStyle = (a: WritingStyle, b: WritingStyle): boolean =>
  a.instructions === b.instructions && a.examples.length === b.examples.length && a.examples.every((text, i) => text === b.examples[i]);
