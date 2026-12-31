import { CliTool } from './types';

/** Reads its prompt only from argv, which is one reason why untrusted text is capped. */
export const antigravity: CliTool = {
  id: 'antigravity',
  command: 'agy',
  extraEnv: [],
  streamsAnswer: true,
  // A shared server would run outside our environment limits and survive a cancel
  prepare: async ({ prompt }) => ({ args: ['--no-server', '--mode', 'plan', '--sandbox', '--print', prompt] }),
  readAnswer: async (stdout) => stdout,
};
