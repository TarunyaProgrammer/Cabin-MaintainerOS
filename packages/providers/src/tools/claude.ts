import { excerpt, REVIEW_JSON_SCHEMA } from '../output';
import { CliTool } from './types';

interface PrintResult {
  is_error?: boolean;
  result?: unknown;
  structured_output?: unknown;
}

function parsePrintResult(stdout: string): PrintResult | null {
  try {
    const value = JSON.parse(stdout);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

export const claude: CliTool = {
  id: 'claude',
  command: 'claude',
  extraEnv: ['CLAUDE_CONFIG_DIR'],
  streamsAnswer: false,

  prepare: async ({ kind, prompt }) => ({
    args: [
      '-p',
      '--tools', '',
      '--restricted',
      '--strict-mcp-config',
      '--safe-mode',
      '--no-session-persistence',
      '--output-format', 'json',
      ...(kind === 'review' ? ['--json-schema', JSON.stringify(REVIEW_JSON_SCHEMA)] : []),
    ],
    stdin: prompt,
  }),

  async readAnswer(stdout) {
    const output = parsePrintResult(stdout);
    if (!output) throw new Error(`Claude returned unreadable output. ${excerpt(stdout)}`);
    if (output.is_error) throw new Error(`Claude reported an error. ${excerpt(String(output.result ?? ''))}`);
    if (output.structured_output) return JSON.stringify(output.structured_output);
    return typeof output.result === 'string' ? output.result : '';
  },

  describeFailure(stdout) {
    const result = parsePrintResult(stdout)?.result;
    return typeof result === 'string' && result ? result : null;
  },
};
