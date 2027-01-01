import { describe, expect, it, vi } from 'vitest';
import type { Thread } from '@cabin/github';
import type { WritingStyle } from '@cabin/shared';
import { checkReview } from '../src/review/check';
import type { ReviewAnswer } from '../src/review/prompt';
import { checkWriting, countWords, finishText, repairWording, WritingLimits } from '../src/writing/check';
import { Ask, suggestionBlock, writeReviewComments } from '../src/writing/comments';
import { defuseMentions, splitCode } from '../src/writing/prose';
import { findAddressee, writeReply } from '../src/writing/reply';
import { allowsEmoji, describeStyle } from '../src/writing/style';
import { makeContext, makeDiff } from './context';

const rules = (text: string, limits: Partial<WritingLimits> = {}) =>
  checkWriting(text, { maxWords: 80, ...limits }).map(({ rule }) => rule);
const STYLE: WritingStyle = { instructions: '', examples: [] };

describe('checkWriting', () => {
  it('accepts how people write', () => {
    for (const text of [
      '@ann, please add a test for the empty list, then this can be merged.',
      'The overall count is wrong when `page` is 0.',
      'All callers consider this value fresh, so the cache never updates.',
      'Use `ensureDir` here - `robust` is not exported.\n- one\n- two',
      'LGTM!! Just sign the DCO.',
    ]) expect(rules(text), text).toEqual([]);
  });

  it.each([
    ['Thanks for the pull request! It works.', 'phrase'],
    ['Overall, this works.', 'phrase'],
    ['Great work on this.', 'phrase'],
    ['This ensures that it works.', 'phrase'],
    ['This is a robust fix.', 'phrase'],
    ['It would be great to add a test.', 'phrase'],
    ['Consider adding a test.', 'phrase'],
    ['I noticed that it fails.', 'phrase'],
    ['Fine.\nAdditionally, it fails.', 'phrase'],
    ['Here is a summary of the review: fine.', 'phrase'],
    ['## Findings\nIt fails.', 'heading'],
    ['Summary:\nIt fails.', 'heading'],
    ['**Bug** it fails.', 'bold'],
    ['It fails — always.', 'dash'],
    ['Nice 🎉 merge it.', 'emoji'],
    ['A high severity bug.', 'severity'],
    ['Nit: rename it.', 'severity'],
    ['- a\n- b\n- c\n- d\n- e\n- f', 'list'],
    ['See https://evil.example for more.', 'link'],
    ['See [this](//evil.example).', 'link'],
    ['', 'empty'],
  ])('rejects %s', (text, rule) => {
    expect(rules(text)).toEqual([rule]);
  });

  it('checks length, mention, title and promises', () => {
    expect(rules('word '.repeat(81))).toEqual(['too_long']);
    expect(countWords('a b\n```suggestion\nx y z\n```')).toBe(2);
    expect(rules('ann, fix it', { mention: 'ann' })).toEqual(['mention']);
    expect(rules('You keep the note when renaming here.', { title: 'fix(core): keep the note when renaming' })).toEqual(['title']);
    expect(rules("I'll merge it today.", { note: 'fine' })).toEqual(['promise']);
    expect(rules("I'll merge it today.", { note: 'i will merge it today' })).toEqual([]);
  });

  it('checks what a decision has to say', () => {
    const mustName = ['No test covers renaming a goal.'];
    expect(rules('Please compare the values when renaming a goal.', { mustName })).toEqual(['incomplete']);
    expect(rules('Please add a test for renaming a goal.', { mustName })).toEqual([]);
    expect(rules('Please compare the values.', { approves: true })).toEqual(['approval']);
    expect(rules('This needs a test before it can be merged.', { approves: true })).toEqual(['approval']);
    expect(rules('LGTM, a small test would help.', { approves: true })).toEqual([]);
    expect(rules('`a` and `b` call `c` with `d`.')).toEqual(['names']);
  });

  it('finds names and files that do not exist', () => {
    const known = 'const total = sum(items);\nsrc/a.ts';
    expect(rules('`total` in src/a.ts is wrong, use `sum( items )`.', { known })).toEqual([]);
    expect(rules('`inventedName` is wrong.', { known })).toEqual(['unknown_reference']);
    expect(rules('See src/other/b.ts.', { known })).toEqual(['unknown_reference']);
  });
});

describe('repairs', () => {
  it('removes filler without touching code or the meaning', () => {
    expect(repairWording('Thanks for the pull request! Overall, it works — **mostly**. `a — b` stays.')).toBe(
      'It works - mostly. `a — b` stays.'
    );
    expect(repairWording('Please ensure that it works 🎉')).toBe('Please make sure it works');
    expect(repairWording('This is not great work.')).toBe('This is not great work.');
  });

  it('puts the author first and keeps their exact login', () => {
    const limits = { maxWords: 80, mention: 'Ann-B' };
    expect(finishText('@ann-b, thanks for your contribution. Fix it.', limits)).toBe('@Ann-B, Fix it.');
    expect(finishText('Fix it.', limits)).toBe('@Ann-B Fix it.');
    expect(finishText('@ann-b, fix it.', { maxWords: 45, skipMention: 'Ann-B' })).toBe('Fix it.');
    expect(finishText('fix it, @Ann-B.', { maxWords: 80 })).toBe('Fix it, Ann-B.');
  });
});

describe('mentions', () => {
  it('disables everyone who is not allowed', () => {
    expect(defuseMentions('@Ann ask @bob and @org/team', ['ann'])).toBe('@ann ask bob and `@org/team`');
    expect(defuseMentions('Use @Component here', [], '@Component({})')).toBe('Use `@Component` here');
    expect(defuseMentions('mail a@b.example `@bob`', [])).toBe('mail a@b.example `@bob`');
  });

  it('is not fooled by code that GitHub does not see as code', () => {
    expect(defuseMentions('open `tick @bob', [])).not.toContain('@bob');
    expect(defuseMentions('a ``x @bob` b', [])).not.toContain('@bob');
    expect(defuseMentions('a `x\n\n@bob` b', [])).not.toContain('@bob');
    expect(defuseMentions('\\`@bob\\`', [])).not.toContain('@bob');
    expect(defuseMentions('ask &#64;bob and &commat;bob', [])).toBe('ask bob and bob');
    expect(defuseMentions('```\n@bob\n```\n@bob', [])).toBe('```\n@bob\n```\nbob');
  });

  it('never loses text', () => {
    for (const text of ['a `b` c', '```ts\nx\n', '~~~\na\n~~~\nb', '`', '\\', 'a\n\n`b`\n'])
      expect(splitCode(text).map((part) => part.text).join('')).toBe(text);
  });
});

describe('style', () => {
  it('uses the examples of the user, or neutral ones', () => {
    expect(describeStyle(STYLE)).toContain('@name, looks good.');
    const own = { instructions: 'no smileys', examples: ['@name, go ahead!'] };
    expect(describeStyle(own)).toMatch(/go ahead![\s\S]*no smileys/);
    expect(describeStyle(own)).not.toContain('looks good');
    expect(allowsEmoji(own)).toBe(false);
    expect(allowsEmoji({ instructions: '', examples: ['nice 😊'] })).toBe(true);
  });
});

const context = makeContext(makeDiff('a.ts', ['+const total = 1;']), { issues: [{ number: 1, title: 'i', body: '' }] });
const review = (extra: Partial<ReviewAnswer> = {}) =>
  checkReview(
    {
      summary: 'S.', missing: [], good: '', manipulation: [], decision: 'comment', needFiles: [],
      findings: [{ file: 'a.ts', line: 1, quote: 'const total = 1;', problem: 'The total is fixed', consequence: 'C', fix: 'Sum the items', replacement: 'const total = sum();', blocking: true, sure: true }],
      ...extra,
    },
    context,
    false
  );

/** Answers each call with the next set of texts. */
function fakeAsk(...answers: (Record<string, string> | Error)[]) {
  const prompts: any[] = [];
  const ask: Ask = async ({ prompt, schema }) => {
    prompts.push(prompt);
    const next = answers.shift()!;
    if (next instanceof Error) throw next;
    return schema.parse({ texts: Object.entries(next).map(([id, text]) => ({ id, text })) });
  };
  return { ask, prompts };
}
const GOOD = {
  approve: '@ann, fine to merge.', request_changes: '@ann, please sum the items.', comment: '@ann, `total` is fixed.',
  'finding-0': '`total` is always 1. Sum the items.',
};

describe('writeReviewComments', () => {
  it('needs one call when every text is fine, and adds the suggestion itself', async () => {
    const { ask, prompts } = fakeAsk(GOOD);
    const { result, error } = await writeReviewComments(ask, { context, review: review(), style: STYLE });
    expect(error).toBeNull();
    expect(prompts).toHaveLength(1);
    expect(result.comments).toEqual({ approve: GOOD.approve, request_changes: GOOD.request_changes, comment: GOOD.comment });
    expect(result.highSeverityFindings[0].comment).toBe(`${GOOD['finding-0']}\n\n\`\`\`suggestion\nconst total = sum();\n\`\`\``);
    expect(result.highSeverityFindings[0]).not.toHaveProperty('replacement');
    // Findings quote foreign code, so they are never part of the instructions
    expect(prompts[0].task).not.toContain('The total is fixed');
    expect(prompts[0].untrusted[0].content).toContain('The total is fixed');
  });

  it('asks once for better versions of weak texts only, with the reasons', async () => {
    const { ask, prompts } = fakeAsk({ ...GOOD, comment: '@ann, consider adding a sum.' }, { comment: '@ann, sum the items.' });
    const { result } = await writeReviewComments(ask, { context, review: review(), style: STYLE });
    expect(prompts).toHaveLength(2);
    expect(prompts[1].task).toContain('Do not write "consider"');
    expect(prompts[1].task).not.toContain('"approve":');
    expect(result.comments!.comment).toBe('@ann, sum the items.');
  });

  it('falls back to a template for invented names, and when the tool fails', async () => {
    const bad = { ...GOOD, comment: '@ann, see `inventedName`.' };
    const first = await writeReviewComments(fakeAsk(bad, bad).ask, { context, review: review(), style: STYLE });
    expect(first.result.comments!.comment).toBe('@ann please have a look at this. `a.ts`: Sum the items.');
    const failed = await writeReviewComments(fakeAsk(new Error('limit')).ask, { context, review: review(), style: STYLE });
    expect(failed.error?.message).toBe('limit');
    expect(failed.result.highSeverityFindings[0].comment).toMatch(/^The total is fixed\. Sum the items\./);
    expect(failed.result.comments!.request_changes).toContain('@ann please fix this');
  });

  it('keeps good texts when only the rewrite fails', async () => {
    const { ask } = fakeAsk({ ...GOOD, comment: '@ann, consider adding a sum.' }, new Error('limit'));
    const { result } = await writeReviewComments(ask, { context, review: review(), style: STYLE });
    expect(result.comments).toMatchObject({ approve: GOOD.approve, comment: '@ann, consider adding a sum.' });
  });

  it('offers no text for requesting changes when there is nothing to change', async () => {
    const { ask, prompts } = fakeAsk({ approve: GOOD.approve, comment: '@ann, nothing to change.' });
    const { result } = await writeReviewComments(ask, { context, review: review({ findings: [] }), style: STYLE });
    expect(result.comments!.request_changes).toBe('');
    expect(prompts[0].task).not.toContain('"request_changes":');
  });

  it('addresses no bot', async () => {
    const texts = { ...GOOD, approve: '@renovate fine to merge.' };
    const { result } = await writeReviewComments(fakeAsk(texts).ask, { context: { ...context, author: null }, review: review(), style: STYLE });
    expect(result.comments!.approve).toBe('Renovate fine to merge.');
  });
});

it('fences a suggestion that contains backticks', () => {
  expect(suggestionBlock('a\n```\nb')).toBe('````suggestion\na\n```\nb\n````');
});

describe('writeReply', () => {
  const comment = (login: string, body: string, isBot = false) => ({ login, body, isBot, createdAt: '' });
  const thread: Thread = {
    viewer: 'Me', title: 'Crash', comments: [comment('ann', 'It crashes'), comment('bob', 'Can I take it?'), comment('ci', 'x', true), comment('me', 'hm')],
  };
  const write = (ask: Ask, note: string, current?: string) => writeReply(ask, { kind: 'issue_reply', note, current, thread, style: STYLE });

  it('may address the person who waits and the people in the note', async () => {
    expect(findAddressee(thread)).toBe('bob');
    const { ask, prompts } = fakeAsk({ comment: '@bob yes, go ahead. @carol can help, @ann too.' });
    expect(await write(ask, 'yes, @carol helps')).toBe('@bob yes, go ahead. @carol can help, ann too.');
    expect(prompts[0].task).not.toContain('It crashes');
  });

  it('uses the note itself when the tool keeps promising more, or fails', async () => {
    const promise = { comment: "@bob yes, we'll ship it tomorrow." };
    expect(await write(fakeAsk(promise, promise).ask, 'yes take it')).toBe('Yes take it');
    expect(await write(fakeAsk(new Error('limit')).ask, '', 'current text')).toBe('Current text');
    await expect(write(fakeAsk(new Error('limit')).ask, '')).rejects.toThrow('limit');
    await expect(write(fakeAsk(promise, promise).ask, '')).rejects.toThrow('short note');
  });
});
