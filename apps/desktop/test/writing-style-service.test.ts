import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pickExamples, toExample, WritingStyleService } from '../src/writing-style-service';

describe('pickExamples', () => {
  const pick = (comments: string[], generated: string[] = []) => pickExamples(comments, generated);

  it('removes names, links and secrets', () => {
    expect(toExample('@ann-b see [the docs](https://x.example) https://y.example/z ghp_secret1')).toBe('@name see the docs  [REDACTED]');
  });

  it('keeps only comments that show a voice', () => {
    const good = '@ann, sign the DCO and rebase!';
    expect(pick([
      good, 'ok', 'x'.repeat(401), '## Summary\nAll is well here', '- one thing\n- two things\n- three things', '@dependabot rebase please now',
      '/assign me to this issue', 'Closes #12 ', 'https://github.com/acme/app/pull/713', '> quoted text from somebody',
      'Overall, this is a robust and comprehensive change.',
    ])).toEqual(['@name, sign the DCO and rebase!']);
  });

  it('leaves out repeated texts and texts that Cabin wrote', () => {
    const change = "@ann, change the branch to 'next' and then reimplement the changes!";
    expect(pick([change, change.replace('ann', 'bob'), `${change} Soon.`])).toHaveLength(1);
    expect(pick([change], ["@carl, change the branch to 'next' and reimplement the changes."])).toEqual([]);
  });

  it('prefers variety and short comments, at most 12', () => {
    const words = 'alpha bravo carbon delta ember falcon garnet harbor indigo jasper kernel lumen meadow nickel orbit'.split(' ');
    const many = words.map((word) => `Please fix ${word} ${word}s ${word}ing first`);
    const picked = pick([...many, 'LGTM, nothing else here', 'Should we keep it?', 'Assigned, have fun']);
    expect(picked).toHaveLength(12);
    expect(picked.slice(0, 4)).toEqual([many[0], 'LGTM, nothing else here', 'Should we keep it?', 'Assigned, have fun']);
  });
});

describe('WritingStyleService', () => {
  let documents: Map<string, unknown>;
  let comments: string[];
  let graphql: ReturnType<typeof vi.fn>;
  let service: WritingStyleService;

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    documents = new Map();
    comments = ['@ann, sign the DCO and rebase!', 'The approval that Cabin wrote'];
    graphql = vi.fn(async () => ({
      viewer: { issueComments: { nodes: comments.map((body) => ({ body, createdAt: '', repository: { isPrivate: false } })) } },
    }));
    const db = {
      getDocument: async (key: string) => (documents.get(key) ?? null) as any,
      saveDocument: async (key: string, value: unknown) => void documents.set(key, value),
      getReviewSessions: async () => [],
      getReviewJobs: async () => [{ result: { comments: { approve: 'The approval that Cabin wrote', request_changes: '', comment: '' } } }] as any,
    };
    service = new WritingStyleService(db, async () => ({ graphql }) as any);
  });
  const LEARNED = { instructions: '', examples: ['@name, sign the DCO and rebase!'] };

  it('proposes a style without saving it', async () => {
    documents.set('writing-style', { instructions: 'short', examples: [] });
    expect(await service.learn()).toEqual({ ...LEARNED, instructions: 'short' });
    expect(documents.get('writing-style')).toEqual({ instructions: 'short', examples: [] });
  });

  it('learns once before the first review', async () => {
    expect(await service.get()).toEqual({ instructions: '', examples: [] });
    expect(await Promise.all([service.getForWriting(), service.getForWriting()])).toEqual([LEARNED, LEARNED]);
    expect(await service.getForWriting()).toEqual(LEARNED);
    expect(graphql).toHaveBeenCalledOnce();
  });

  it('never replaces a style that the user saved, also not one saved meanwhile', async () => {
    const own = { instructions: 'mine', examples: [] };
    graphql.mockImplementationOnce(async () => {
      await service.save(own);
      return { viewer: {} };
    });
    expect(await service.getForWriting()).toEqual(own);
    expect(documents.get('writing-style')).toEqual(own);
  });

  it('writes without a style when GitHub fails, and tries again later', async () => {
    graphql.mockRejectedValueOnce(new Error('502'));
    expect(await service.getForWriting()).toEqual({ instructions: '', examples: [] });
    expect(documents.size).toBe(0);
    expect(await service.getForWriting()).toEqual(LEARNED);
  });
});
