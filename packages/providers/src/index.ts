import { promises as fs } from 'fs';
import * as path from 'path';
import type { z } from 'zod';
import { AI_TOOL_LABELS, AiToolId, ReviewResult } from '@cabin/shared';
import { excerptEnd, parseAnswer, parseReview, REVIEW_JSON_SCHEMA } from './output';
import {
  buildChatPrompt,
  buildReviewPrompt,
  buildStructuredPrompt,
  MAX_UNTRUSTED_BYTES,
  StructuredPromptInput,
} from './prompts';
import { TOOLS } from './registry';
import { DEFAULT_TIMEOUT_MS, runCli, withTempDir } from './runner';

export { detectTools, locateTool } from './registry';
export { MAX_UNTRUSTED_BYTES } from './prompts';
export type { StructuredPromptInput, UntrustedPart } from './prompts';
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
  diff: string;
  /** True when GitHub withheld part of the changes. */
  incomplete?: boolean;
}

export interface ChatRequest extends PullRequestOptions {
  question: string;
  context: string;
}

export interface AIProvider {
  review(request: ReviewRequest): Promise<ReviewResult>;
  /** Here onLog receives only the answer itself, from tools that write it progressively. */
  chat(request: ChatRequest): Promise<string>;
  /** Any other task whose answer is one validated JSON object. */
  structured<T>(request: StructuredRequest<T>): Promise<T>;
}

export class CliProvider implements AIProvider {
  private readonly label: string;
  private readonly timeoutMs: number;

  constructor(private readonly toolId: AiToolId, options: { timeoutMs?: number } = {}) {
    this.label = AI_TOOL_LABELS[toolId];
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async review({ diff, incomplete = false, prNumber, onLog, ...options }: ReviewRequest): Promise<ReviewResult> {
    if (!diff.trim()) {
      throw new Error(`Pull request #${prNumber} has an empty diff, so there is nothing to review.`);
    }
    const { text, truncated } = buildReviewPrompt(prNumber, diff, incomplete);
    if (truncated) {
      onLog(`[Cabin AI] Diff truncated to ${MAX_UNTRUSTED_BYTES} bytes. The review is partial and needs a manual check.\n`);
    }
    if (incomplete) {
      onLog('[Cabin AI] GitHub did not provide all changes. The review is partial and needs a manual check.\n');
    }

    onLog(`[Cabin AI] ${this.label} is reviewing PR #${prNumber}...\n`);
    let output: string;
    try {
      output = await this.run(text, options, {
        jsonSchema: REVIEW_JSON_SCHEMA,
        onAnswer: onLog,
        onErrorOutput: (chunk) => onLog(`[CLI Error] ${chunk}`),
      });
    } catch (err) {
      onLog(`[Cabin AI] ${(err as Error).message}\n`);
      throw err;
    }
    const result = { ...parseReview(this.label, output), tool: this.toolId };
    return truncated || incomplete ? { ...result, estimatedApprovalRecommendation: 'needs_manual_review' } : result;
  }

  async chat({ question, context, prNumber, onLog, ...options }: ChatRequest): Promise<string> {
    const { text } = buildChatPrompt(prNumber, question, context);
    return this.run(text, options, { onAnswer: onLog });
  }

  async structured<T>({ noun, prompt, schema, jsonSchema, ...options }: StructuredRequest<T>): Promise<T> {
    const output = await this.run(buildStructuredPrompt(prompt).text, options, { jsonSchema });
    return parseAnswer(this.label, noun, schema, output);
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
