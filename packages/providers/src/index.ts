import { promises as fs } from 'fs';
import * as path from 'path';
import { AI_TOOL_LABELS, AiToolId, ReviewResult } from '@cabin/shared';
import { excerptEnd, parseReview } from './output';
import { buildChatPrompt, buildReviewPrompt, MAX_UNTRUSTED_BYTES } from './prompts';
import { TOOLS } from './registry';
import { DEFAULT_TIMEOUT_MS, runCli, withTempDir } from './runner';

export { detectTools, locateTool } from './registry';
export { MAX_UNTRUSTED_BYTES } from './prompts';
export { DEFAULT_TIMEOUT_MS, MAX_OUTPUT_CHARS, stopAllRuns } from './runner';

interface RunOptions {
  prNumber: number;
  executablePath: string;
  onLog: (chunk: string) => void;
  signal?: AbortSignal;
}

export interface ReviewRequest extends RunOptions {
  diff: string;
}

export interface ChatRequest extends RunOptions {
  question: string;
  context: string;
}

export interface AIProvider {
  review(request: ReviewRequest): Promise<ReviewResult>;
  /** Here onLog receives only the answer itself, from tools that write it progressively. */
  chat(request: ChatRequest): Promise<string>;
}

export class CliProvider implements AIProvider {
  private readonly label: string;
  private readonly timeoutMs: number;

  constructor(private readonly toolId: AiToolId, options: { timeoutMs?: number } = {}) {
    this.label = AI_TOOL_LABELS[toolId];
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async review({ diff, prNumber, onLog, ...options }: ReviewRequest): Promise<ReviewResult> {
    if (!diff.trim()) {
      throw new Error(`Pull request #${prNumber} has an empty diff, so there is nothing to review.`);
    }
    const { text, truncated } = buildReviewPrompt(prNumber, diff);
    if (truncated) {
      onLog(`[Cabin AI] Diff truncated to ${MAX_UNTRUSTED_BYTES} bytes. The review is partial and needs a manual check.\n`);
    }

    onLog(`[Cabin AI] ${this.label} is reviewing PR #${prNumber}...\n`);
    let output: string;
    try {
      output = await this.run('review', text, { ...options, prNumber, onLog });
    } catch (err) {
      onLog(`[Cabin AI] ${(err as Error).message}\n`);
      throw err;
    }
    const result = { ...parseReview(this.label, output), tool: this.toolId };
    return truncated ? { ...result, estimatedApprovalRecommendation: 'needs_manual_review' } : result;
  }

  async chat({ question, context, ...options }: ChatRequest): Promise<string> {
    const { text } = buildChatPrompt(options.prNumber, question, context);
    return this.run('chat', text, options);
  }

  private run(kind: 'review' | 'chat', prompt: string, { executablePath, onLog, signal }: RunOptions): Promise<string> {
    const tool = TOOLS[this.toolId];
    return withTempDir(async (ioDir) => {
      // Never the contributor's checkout: its files could configure or instruct the CLI.
      const cwd = path.join(ioDir, 'empty');
      await fs.mkdir(cwd);

      const { code, signal: exitSignal, stdout, stderr } = await runCli({
        label: this.label,
        executable: executablePath,
        ...(await tool.prepare({ kind, prompt, ioDir })),
        cwd,
        extraEnv: tool.extraEnv,
        timeoutMs: this.timeoutMs,
        signal,
        onStdout: tool.streamsAnswer ? onLog : undefined,
        onStderr: tool.streamsAnswer && kind === 'review' ? (chunk) => onLog(`[CLI Error] ${chunk}`) : undefined,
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
