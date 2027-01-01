import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { StoredReviewJob } from '@cabin/database';
import type { AiToolId, ReviewJob, ReviewResult } from '@cabin/shared';
import { MAX_FINISHED_JOBS, ReviewQueueService } from '../src/review-queue/review-queue-service';

const DAY = 24 * 60 * 60 * 1000;
const RESULT = { summary: 's', missing: [] } as unknown as ReviewResult;
const STYLE = { instructions: 'short', examples: [] };
const request = (number: number) => ({ ref: { owner: 'acme', repo: 'app', number }, title: `PR ${number}`, author: 'ann' });

let stored: Map<string, StoredReviewJob>;
let token: boolean;
let toolError: string | null;
/** Reviews that are running, by PR number. */
let running: Map<number, { finish(): void; fail(message: string): void; signal: AbortSignal }>;
let started: number[];
let fetchContext: ReturnType<typeof vi.fn>;
const writeComments = vi.fn();
const onUpdated = vi.fn();
const onBatchFinished = vi.fn();
let queue: ReviewQueueService;

function createQueue() {
  return new ReviewQueueService({
    db: {
      getReviewJobs: async () => [...stored.values()],
      updateReviewJobs: async (save, remove = []) => {
        save.forEach((job) => stored.set(job.id, job));
        remove.forEach((id) => stored.delete(id));
      },
    },
    getClient: async () => (token ? ({} as any) : null),
    resolveTool: async (requested) => {
      if (toolError) throw new Error(toolError);
      return { tool: requested ?? 'claude', executablePath: '/bin/tool' };
    },
    onUpdated,
    onLog: () => {},
    onBatchFinished,
    fetchContext: fetchContext as any,
    getStyle: async () => STYLE,
    createProvider: () => ({
      writeComments,
      review: ({ prNumber, signal }) =>
      new Promise((resolve, reject) => {
        started.push(prNumber);
        const end = (finish: () => void) => () => { running.delete(prNumber); finish(); };
        running.set(prNumber, {
          signal: signal!,
          finish: end(() => resolve({ result: RESULT } as any)),
          fail: (message) => end(() => reject(new Error(message)))(),
        });
        signal!.addEventListener('abort', end(() => reject(new Error('was cancelled'))));
      }),
    }),
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const states = () => Object.fromEntries(queue.list().map((job) => [job.ref.number, job.state]));
const jobOf = (number: number) => queue.list().find((job) => job.ref.number === number)!;
async function finish(...numbers: number[]) {
  for (const number of numbers) {
    running.get(number)!.finish();
    await settle();
  }
}
async function fail(number: number, message = 'usage limit reached') {
  running.get(number)!.fail(message);
  await settle();
}
async function enqueue(numbers: number[], options?: { tool?: AiToolId; first?: boolean }): Promise<ReviewJob[]> {
  const jobs = await queue.queue(numbers.map(request), options);
  await settle();
  return jobs;
}

beforeEach(async () => {
  vi.clearAllMocks();
  stored = new Map();
  writeComments.mockImplementation(async ({ review }) => review.result);
  token = true;
  toolError = null;
  running = new Map();
  started = [];
  fetchContext = vi.fn(async (_client, ref) => ({ diff: '+x', headSha: `head-${ref.number}`, incomplete: false }));
  queue = createQueue();
  await queue.start();
});
afterEach(() => queue.stop());

it('runs two at a time, in order, and stores each result', async () => {
  await enqueue([1, 2, 3, 4]);
  expect(states()).toEqual({ 1: 'reviewing', 2: 'reviewing', 3: 'waiting', 4: 'waiting' });
  await finish(2, 1, 3, 4);
  expect(started).toEqual([1, 2, 3, 4]);
  expect(jobOf(1)).toMatchObject({ state: 'ready', result: RESULT, headSha: 'head-1', seen: false });
  expect([...stored.values()].map((job) => job.state)).toEqual(Array(4).fill('ready'));
  expect(onBatchFinished.mock.calls).toEqual([[{ ready: 4, failed: 0 }]]);
});

it('puts a review from the page of a PR first, also when it was already waiting', async () => {
  await enqueue([1, 2, 3, 4]);
  await enqueue([5], { first: true });
  await enqueue([4], { first: true });
  await finish(1, 2, 4, 5);
  expect(started).toEqual([1, 2, 4, 5, 3]);
});

it('keeps one job per PR and tool', async () => {
  const [first] = await enqueue([1, 2, 3]);
  const again = await enqueue([1, 3, 3]);
  expect(again.map((job) => job.id)).toEqual([first.id, jobOf(3).id, jobOf(3).id]);
  expect(await queue.queue([{ ...request(1), ref: { owner: 'ACME', repo: 'App', number: 1 } }])).toMatchObject([{ id: first.id }]);
  expect(queue.list()).toHaveLength(3);
  await enqueue([1], { tool: 'codex' });
  expect(queue.list()).toHaveLength(4);
});

it('keeps an old result until the new one is ready', async () => {
  const [old] = await enqueue([1]);
  await finish(1);
  await enqueue([1]);
  await fail(1);
  expect(queue.list().map((job) => job.state)).toEqual(['ready', 'failed']);
  await enqueue([1]);
  expect(queue.list().map((job) => job.state)).toEqual(['ready', 'reviewing']);
  expect(queue.list()[0].id).toBe(old.id);
  await finish(1);
  expect(queue.list().map((job) => job.id)).not.toContain(old.id);
  expect(stored.size).toBe(1);
});

it('rejects when nothing could run', async () => {
  token = false;
  await expect(enqueue([1])).rejects.toThrow('No GitHub token');
  token = true;
  toolError = 'AI is off.';
  await expect(enqueue([1])).rejects.toThrow('AI is off');
  expect(queue.list()).toEqual([]);
});

it('continues interrupted jobs after a restart and keeps finished ones', async () => {
  await enqueue([1]);
  await finish(1);
  await enqueue([2, 3, 4]);
  queue.stop();
  await settle();
  expect([...stored.values()].map((job) => job.state)).toEqual(['ready', 'reviewing', 'reviewing', 'waiting']);

  queue = createQueue();
  started = [];
  await queue.start();
  await settle();
  expect(started).toEqual([2, 3]);
  expect(states()).toEqual({ 1: 'ready', 2: 'reviewing', 3: 'reviewing', 4: 'waiting' });
});

it('cancels waiting and running jobs and goes on with the rest', async () => {
  await enqueue([1, 2, 3, 4]);
  const { signal } = running.get(1)!;
  await queue.cancel([jobOf(1).id, jobOf(3).id, 'unknown']);
  await settle();
  expect(signal.aborted).toBe(true);
  expect(states()).toEqual({ 1: 'cancelled', 2: 'reviewing', 3: 'cancelled', 4: 'reviewing' });
  await finish(2, 4);
  expect(onBatchFinished).toHaveBeenCalledExactlyOnceWith({ ready: 2, failed: 0 });
});

it('cancels while the changes are fetched and ignores the late answer', async () => {
  let answer!: (diff: object) => void;
  fetchContext.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  await enqueue([1]);
  await queue.cancel([jobOf(1).id]);
  answer({ diff: '+x', headSha: 'late', incomplete: false });
  await settle();
  expect(jobOf(1)).toMatchObject({ state: 'cancelled', headSha: null });
  expect(started).toEqual([]);
  expect(onBatchFinished).not.toHaveBeenCalled();
});

it('retries only failed and cancelled jobs', async () => {
  await enqueue([1, 2]);
  await fail(1);
  await finish(2);
  await expect(queue.retry(jobOf(2).id)).rejects.toThrow('Only a failed');
  await expect(queue.retry('unknown')).rejects.toThrow('no longer exists');
  await queue.retry(jobOf(1).id);
  await settle();
  expect(jobOf(1)).toMatchObject({ state: 'reviewing', error: null, finishedAt: null });
});

it('does not let one failure stop the others', async () => {
  fetchContext.mockRejectedValueOnce(new Error('Not Found ghp_secret123'));
  await enqueue([1, 2, 3]);
  await finish(2, 3);
  expect(states()).toEqual({ 1: 'failed', 2: 'ready', 3: 'ready' });
  expect(jobOf(1).error).toBe('Not Found [REDACTED]');
  expect(onBatchFinished).toHaveBeenCalledExactlyOnceWith({ ready: 2, failed: 1 });
});

it('stops asking a tool that failed three times in a row', async () => {
  await enqueue([1, 2, 3, 4, 5, 6, 7]);
  await enqueue([8], { tool: 'codex' });
  await fail(1);
  await fail(2);
  await finish(3); // a success starts the count again
  await fail(4);
  await fail(5);
  expect(states()).toMatchObject({ 6: 'reviewing', 7: 'reviewing' });
  await enqueue([9]);
  await fail(6);
  expect(states()).toMatchObject({ 7: 'reviewing', 8: 'reviewing', 9: 'failed' });
  expect(jobOf(9).error).toMatch(/Claude failed 3 times in a row.*usage limit reached/);
  expect(started).not.toContain(9);
});

it('does not blame the tool when GitHub fails', async () => {
  fetchContext.mockRejectedValue(new Error('502'));
  await enqueue([1, 2, 3, 4, 5]);
  expect(fetchContext).toHaveBeenCalledTimes(5);
});

it('marks results as outdated from newer information only', async () => {
  await enqueue([1, 2]);
  await finish(1, 2);
  const heads = [{ owner: 'Acme', repo: 'app', number: 1, headSha: 'new' }];
  await queue.updateHeads(heads, new Date(Date.now() - DAY).toISOString());
  await queue.updateHeads(heads, null);
  expect(jobOf(1).outdated).toBe(false);
  const later = new Date(Date.now() + 1000).toISOString();
  await queue.updateHeads(heads, later);
  expect([jobOf(1).outdated, jobOf(2).outdated]).toEqual([true, false]);
  await queue.updateHeads([{ ...heads[0], headSha: 'head-1' }], later);
  expect(jobOf(1).outdated).toBe(false);
});

it('marks only finished jobs as seen', async () => {
  await enqueue([1, 2]);
  await finish(1);
  await queue.markSeen(queue.list().map((job) => job.id));
  expect([jobOf(1).seen, jobOf(2).seen]).toEqual([true, false]);
});

it('removes old results and keeps a limited number, but never unfinished jobs', async () => {
  await enqueue([1]);
  await finish(1);
  const [template] = stored.values();
  queue.stop();
  const add = (number: number, age: number, extra = {}) =>
    stored.set(`job-${number}`, {
      ...template, id: `job-${number}`, position: number, ref: { ...template.ref, number },
      finishedAt: new Date(Date.now() - age).toISOString(), ...extra,
    });
  stored.clear();
  add(1, 31 * DAY);
  add(2, 31 * DAY, { state: 'waiting', finishedAt: null });
  for (let i = 0; i < MAX_FINISHED_JOBS + 5; i++) add(10 + i, i * 1000);
  queue = createQueue();
  await queue.start();
  expect(stored.has('job-1')).toBe(false);
  expect(stored.has('job-2')).toBe(true);
  expect(stored.size).toBe(MAX_FINISHED_JOBS + 1);
  expect(stored.has(`job-${10 + MAX_FINISHED_JOBS}`)).toBe(false);
});

it('joins updates that arrive together', async () => {
  await enqueue([1, 2, 3]);
  await finish(1, 2, 3);
  await vi.waitFor(() => expect(onUpdated).toHaveBeenCalled());
  expect(onUpdated).toHaveBeenCalledOnce();
  expect(onUpdated.mock.calls[0][0]).toHaveLength(3);
  expect(onUpdated.mock.calls[0][0][0]).not.toHaveProperty('position');
});

it('writes the comments in the style of the user after the review', async () => {
  let answer!: (result: ReviewResult) => void;
  writeComments.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  await enqueue([1, 2, 3]);
  await finish(1);
  expect(states()).toEqual({ 1: 'writing', 2: 'reviewing', 3: 'waiting' });
  expect(writeComments.mock.calls[0][0]).toMatchObject({ prNumber: 1, style: STYLE, review: { result: RESULT } });
  answer({ ...RESULT, summary: 'written' });
  await settle();
  expect(jobOf(1)).toMatchObject({ state: 'ready', result: { summary: 'written' } });
});

it('repeats a job that was interrupted while writing', async () => {
  writeComments.mockReturnValueOnce(new Promise(() => {}));
  await enqueue([1]);
  await finish(1);
  queue.stop();
  expect([...stored.values()].map((job) => job.state)).toEqual(['writing']);
  queue = createQueue();
  await queue.start();
  await settle();
  expect(started).toEqual([1, 1]);
});
