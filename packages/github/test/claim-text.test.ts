import { expect, it } from 'vitest';
import { readClaimIntent } from '../src/claim-text';

const read = (body: string) => readClaimIntent(body, 'ann', 12);

it.each([
  'I would like to take this one. I have been in this hook for #63.',
  'I would like to take this one, too.',
  "I'd like to work on this",
  'I’d love to work on this issue!',
  'id like to work on this',
  'Hi! Can I work on this?',
  'Hey @maintainer, can I please take this up?',
  'May I take this issue?',
  'Could I be assigned to this issue?',
  'Can I get assigned?',
  'assign me',
  'Please assign this to me',
  'Please assign this issue to me 🙏',
  'Kindly assign me this issue.',
  'please assign',
  'Pls assign it',
  'Could you assign this to me?',
  'Would you mind assigning me?',
  "I'll take this",
  'I will take it.',
  "I'll work on this over the weekend",
  "I'm working on this",
  'I have started working on this issue',
  "I'm interested in working on this issue",
  'I would be happy to take this.',
  'Let me take this one',
  'Do you mind if I take this?',
  'Please let me know if I can work on this.',
  'Would love to take this!',
  "Is anyone working on this? If not, I'd like to take it.",
  "I'd like to take this if nobody else is working on it",
  'If no one is on it I would like to fix this',
  'This is not assigned yet, so I would like to work on this issue',
  "I can't work on #5, but I would like to take this",
  "I'd like to work on #12",
  'I want to work on this documentation issue',
  'I have never used Swift. I would like to work on this.',
  '/assign',
  '/assign me',
  '/assign @ann',
  'Hello\n/claim',
  '.take',
  'I would like to take this @maintainer',
  '> Is anybody on it?\n\nI would like to take this.',
])('reads a claim in %j', (body) => {
  expect(read(body)).toBe('claim');
});

it.each([
  'Is anyone working on this?',
  'is this still available?',
  '@x would you like to take this?',
  'Would anyone like to work on this?',
  'Want to work on this?',
  '@bob please assign a reviewer',
  'Please assign @bob',
  '/assign @bob',
  'Can you take this?',
  'You can take this',
  'He can take this',
  'How can I fix this?',
  'Who can I ask about this?',
  'Why did you assign me?',
  'Please do not assign me',
  "Don't assign this to me",
  'I wish I could work on this',
  'I would like to take this opportunity to thank you',
  'I would like to take this further with Apple',
  'I can take it from here',
  'I can reproduce this',
  'I would like to see this fixed',
  'I would like to work on #5',
  "I'd like to take this but I can't right now",
  'I would never want to work on this',
  '> I would like to take this one',
  '```\nI would like to take this one\n```',
  '~~~\n/assign\n',
  'Comment `/assign` to claim an issue',
  '    /assign',
  '<!-- I would like to take this -->',
  'You wrote "I would like to take this one", is that still true?',
  'Thanks for taking this',
  'Should I take this?',
  '',
])('does not read a claim in %j', (body) => {
  expect(read(body)).not.toBe('claim');
});

it.each([
  'Please unassign me',
  '/unassign',
  "I'm no longer working on this",
  'I am no longer able to work on this',
  "Sorry, I can't work on this",
  "I won't be able to finish this",
  "I'm not working on this anymore",
  'I have to drop this',
  'I would like to take this. Actually, please unassign me.',
  'Never mind',
])('reads a withdrawal in %j', (body) => {
  expect(read(body)).toBe('withdraw');
});

it.each(['Are you no longer working on this?', 'Please do not unassign me', '/unassign @bob', "I can't work on #5",
  "I can't work on this until Monday"])(
  'does not read a withdrawal in %j',
  (body) => {
    expect(read(body)).toBeNull();
  }
);

it('stays fast on hostile input', () => {
  const started = Date.now();
  for (const piece of ['i would really ', 'assign this ', 'i am already ', 'this a-', '`', '<!--', '"', 'but not ']) read(piece.repeat(20_000));
  expect(Date.now() - started).toBeLessThan(500);
});
