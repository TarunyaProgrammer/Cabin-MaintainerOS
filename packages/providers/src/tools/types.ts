import { AiToolId } from '@cabin/shared';

export interface ToolRequest {
  prompt: string;
  /** Shape of the answer, for tools that can enforce one. Without it the answer is plain text. */
  jsonSchema?: object;
  /** Private directory for files exchanged with the CLI. It is not the working directory. */
  ioDir: string;
}

export interface ToolInvocation {
  args: string[];
  stdin?: string;
}

/** What differs between the CLIs. Process handling, prompts and validation are shared. */
export interface CliTool {
  id: AiToolId;
  /** Command name searched for when no custom path is set. */
  command: string;
  /** Variables needed to find the user's login. Never tokens or API keys. */
  extraEnv: readonly string[];
  /** True when stdout is the answer as plain text, so it can be shown while it is written. */
  streamsAnswer: boolean;
  /** Must use the strictest mode of the CLI, because the prompt contains text written by contributors. */
  prepare(request: ToolRequest): Promise<ToolInvocation>;
  readAnswer(stdout: string, ioDir: string): Promise<string>;
  /** The CLI's own explanation of a nonzero exit, when it is not on stderr. */
  describeFailure?(stdout: string): string | null;
}
