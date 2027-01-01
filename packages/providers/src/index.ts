import { promises as fs } from 'fs';
import * as path from 'path';
import type { z } from 'zod';
import type { ContextFile, ReviewContext } from '@cabin/github';
import { AI_TOOL_LABELS, AiToolId, ReviewResult } from '@cabin/shared';
import { excerptEnd, parseAnswer } from './output';
import { buildChatPrompt, buildStructuredPrompt, MAX_UNTRUSTED_BYTES, StructuredPromptInput } from './prompts';
import { TOOLS } from './registry';
import { CheckedReview, checkReview } from './review/check';
import { buildReviewPrompt, MAX_NEEDED_FILES, REVIEW_JSON_SCHEMA, ReviewAnswer, ReviewAnswerSchema, SecondRound } from './review/prompt';
import { DEFAULT_TIMEOUT_MS, runCli, withTempDir } from './runner';
import { Ask, CommentsInput, writeReviewComments } from './writing/comments';
import { ReplyInput, writeReply } from './writing/reply';

export { detectTools, locateTool } from './registry';
export { MAX_UNTRUSTED_BYTES } from './prompts';
export type { StructuredPromptInput, UntrustedPart } from './prompts';
export type { CheckedReview } from './review/check';
export { checkWriting, countWords, finishText, MAX_BODY_WORDS, MAX_FINDING_WORDS } from './writing/check';
export type { WritingLimits, WritingProblem } from './writing/check';
export { PLAIN_LANGUAGE } from './writing/language';
export { defuseMentions } from './writing/prose';
export { EMPTY_STYLE } from './writing/style';
export { DEFAULT_TIMEOUT_MS, MAX_OUTPUT_CHARS, stopAllRuns } from './runner';

interface RunOptions {
  executablePath: string;
  signal?: AbortSignal;
}

interface PullRequestOptions extends RunOptions {
  prNumber: number;
  onLog: (chunk: string) => void;
}

/** What one run needs beyond the prompt. */
interface OutputOptions {
  jsonSchema?: object;
  /** Receives stdout of tools that write their answer progressively. */
  onAnswer?: (chunk: string) => void;
  onErrorOutput?: (chunk: string) => void;
}

export interface StructuredRequest<T> extends RunOptions {
  /** Names the answer in error messages, e.g. "issue draft". */
  noun: string;
  prompt: StructuredPromptInput;
  /** Every answer is validated with this. */
  schema: z.ZodType<T>;
  /** The same shape as strict JSON Schema, for tools that can enforce one. */
  jsonSchema: object;
}

export interface ReviewRequest extends PullRequestOptions {
  context: ReviewContext;
}

export interface CommentsRequest extends PullRequestOptions, CommentsInput {}

export interface ReplyRequest extends RunOptions, ReplyInput {}

export interface ChatRequest extends PullRequestOptions {
  question: string;
  context: string;
}

export interface AIProvider {
  /** Finds problems and checks them against the code. */
  review(request: ReviewRequest): Promise<CheckedReview>;
  /** Adds the comments to the author. Rejects only when cancelled: without the tool it uses plain templates. */
  writeComments(request: CommentsRequest): Promise<ReviewResult>;
  /** A comment from the user's rough note. */
  writeText(request: ReplyRequest): Promise<string>;
  /** Here onLog receives only the answer itself, from tools that write it progressively. */
  chat(request: ChatRequest): Promise<string>;
  /** Any other task whose answer is one validated JSON object. */
  structured<T>(request: StructuredRequest<T>): Promise<T>;
}

/** The tool said that files it has not seen decide, so its approval is worth nothing. */
function withoutApproval(checked: CheckedReview): CheckedReview {
  const { result } = checked;
  if (result.estimatedApprovalRecommendation !== 'approve') return checked;
  return {
    ...checked,
    result: {
      ...result,
      summary: `${result.summary} The files that decide could not be checked, so look at them yourself.`,
      estimatedApprovalRecommendation: 'needs_manual_review',
    },
  };
}

export class CliProvider implements AIProvider {
  private readonly label: string;
  private readonly timeoutMs: number;

  constructor(private readonly toolId: AiToolId, options: { timeoutMs?: number } = {}) {
    this.label = AI_TOOL_LABELS[toolId];
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async review({ context, prNumber, onLog, ...options }: ReviewRequest): Promise<CheckedReview> {
    if (!context.diff.trim()) {
      throw new Error(`Pull request #${prNumber} has an empty diff, so there is nothing to review.`);
    }
    const log = (message: string) => onLog(`[Cabin AI] ${message}\n`);
    const ask = async (second?: SecondRound) => {
      const { prompt, truncated } = buildReviewPrompt(context, second);
      if (truncated) log(`Diff truncated to fit ${MAX_UNTRUSTED_BYTES} bytes. The review is partial and needs a manual check.`);
      const answer: ReviewAnswer = await this.ask(
        { noun: 'review', prompt, schema: ReviewAnswerSchema, jsonSchema: REVIEW_JSON_SCHEMA },
        options,
        { onAnswer: onLog, onErrorOutput: (chunk) => onLog(`[CLI Error] ${chunk}`) }
      );
      return { answer, checked: checkReview(answer, context, truncated || context.incomplete) };
    };

    if (context.incomplete) log('GitHub did not provide all changes. The review is partial and needs a manual check.');
    log(`${this.label} is reviewing PR #${prNumber}...`);
    try {
      const first = await ask();
      const files = await this.readNeededFiles(first.answer, context);
      if (files.length === 0) return this.finishReview(first.checked, log);

      log(`Checking again with ${files.map(({ path: file }) => file).join(', ')}...`);
      const second = await ask({ answer: first.answer, files }).catch((err: Error) => {
        if (options.signal?.aborted) throw err;
        log(`The second round failed, so the first answer is used. ${err.message}`);
        return null;
      });
      if (!second) return this.finishReview(withoutApproval(first.checked), log);
      // Seen once is enough: a quiet second round must not hide an attempt to steer the review
      const manipulation = [...new Set([...first.answer.manipulation, ...second.answer.manipulation])];
      const isPartial = second.checked.result.estimatedApprovalRecommendation === 'needs_manual_review';
      return this.finishReview(checkReview({ ...second.answer, manipulation }, context, isPartial), log);
    } catch (err) {
      log((err as Error).message);
      throw err;
    }
  }

  private async readNeededFiles({ needFiles }: ReviewAnswer, context: ReviewContext): Promise<ContextFile[]> {
    const seen = new Set(context.files.map((file) => file.path));
    const wanted = [...new Set(needFiles)].filter((file) => context.paths.includes(file) && !seen.has(file));
    if (wanted.length === 0) return [];
    return context.readFiles(wanted.slice(0, MAX_NEEDED_FILES)).catch(() => []);
  }

  private finishReview(checked: CheckedReview, log: (message: string) => void): CheckedReview {
    checked.dropped.forEach((reason) => log(`Finding left out: ${reason}.`));
    return { ...checked, result: { ...checked.result, tool: this.toolId } };
  }

  async writeComments({ prNumber: _, onLog, context, review, style, ...options }: CommentsRequest): Promise<ReviewResult> {
    onLog(`[Cabin AI] ${this.label} is writing the comments...\n`);
    const { result, error } = await writeReviewComments(this.bindAsk(options), { context, review, style });
    if (options.signal?.aborted) throw error ?? new Error(`${this.label} was cancelled.`);
    if (error) onLog(`[Cabin AI] Some comments use a plain template. ${error.message}\n`);
    return result;
  }

  writeText({ executablePath, signal, ...input }: ReplyRequest): Promise<string> {
    return writeReply(this.bindAsk({ executablePath, signal }), input);
  }

  async chat({ question, context, prNumber, onLog, ...options }: ChatRequest): Promise<string> {
    const { text } = buildChatPrompt(prNumber, question, context);
    return this.run(text, options, { onAnswer: onLog });
  }

  structured<T>({ noun, prompt, schema, jsonSchema, ...options }: StructuredRequest<T>): Promise<T> {
    return this.ask({ noun, prompt, schema, jsonSchema }, options);
  }

  private bindAsk(options: RunOptions): Ask {
    return (request) => this.ask(request, options);
  }

  private async ask<T>(
    { noun, prompt, schema, jsonSchema }: Omit<StructuredRequest<T>, keyof RunOptions>,
    options: RunOptions,
    output: Omit<OutputOptions, 'jsonSchema'> = {}
  ): Promise<T> {
    const answer = await this.run(buildStructuredPrompt(prompt).text, options, { ...output, jsonSchema });
    return parseAnswer(this.label, noun, schema, answer);
  }

  private run(
    prompt: string,
    { executablePath, signal }: RunOptions,
    { jsonSchema, onAnswer, onErrorOutput }: OutputOptions
  ): Promise<string> {
    const tool = TOOLS[this.toolId];
    return withTempDir(async (ioDir) => {
      // Never the contributor's checkout: its files could configure or instruct the CLI.
      const cwd = path.join(ioDir, 'empty');
      await fs.mkdir(cwd);

      const { code, signal: exitSignal, stdout, stderr } = await runCli({
        label: this.label,
        executable: executablePath,
        ...(await tool.prepare({ prompt, jsonSchema, ioDir })),
        cwd,
        extraEnv: tool.extraEnv,
        timeoutMs: this.timeoutMs,
        signal,
        onStdout: tool.streamsAnswer ? onAnswer : undefined,
        onStderr: tool.streamsAnswer ? onErrorOutput : undefined,
      });
      if (code !== 0) {
        const reason = code === null ? `was killed by ${exitSignal}` : `exited with code ${code}`;
        throw new Error(`${this.label} ${reason}. ${excerptEnd(tool.describeFailure?.(stdout) || stderr || stdout)}`);
      }
      const answer = await tool.readAnswer(stdout, ioDir);
      if (!answer.trim()) {
        throw new Error(`${this.label} returned an empty answer. ${excerptEnd(stderr)}`);
      }
      return answer;
    });
  }
}
