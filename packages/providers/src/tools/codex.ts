import { promises as fs } from 'fs';
import * as path from 'path';
import { REVIEW_JSON_SCHEMA } from '../output';
import { MAX_OUTPUT_CHARS } from '../runner';
import { CliTool } from './types';

// The read-only sandbox still allows reading any file, and by default the CLI also offers web access and
// the user's connected apps, which can write. A review needs none of these.
const DISABLED_FEATURES = [
  'shell_tool',
  'unified_exec',
  'code_mode_host',
  'apps',
  'plugins',
  'hooks',
  'multi_agent',
  'browser_use',
  'in_app_browser',
  'computer_use',
  'image_generation',
  'view_image',
  'workspace_dependencies',
];

const ANSWER_FILE = 'answer.txt';

export const codex: CliTool = {
  id: 'codex',
  command: 'codex',
  extraEnv: ['CODEX_HOME'],
  streamsAnswer: false,

  async prepare({ kind, prompt, ioDir }) {
    const args = [
      'exec',
      '--sandbox', 'read-only',
      '--ephemeral',
      '--ignore-user-config',
      '--ignore-rules',
      '--skip-git-repo-check',
      '--color', 'never',
      '-c', 'web_search="disabled"',
      ...DISABLED_FEATURES.flatMap((feature) => ['--disable', feature]),
      '-o', path.join(ioDir, ANSWER_FILE),
    ];
    if (kind === 'review') {
      const schemaPath = path.join(ioDir, 'schema.json');
      await fs.writeFile(schemaPath, JSON.stringify(REVIEW_JSON_SCHEMA));
      args.push('--output-schema', schemaPath);
    }
    return { args: [...args, '-'], stdin: prompt };
  },

  async readAnswer(_stdout, ioDir) {
    const file = path.join(ioDir, ANSWER_FILE);
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat?.isFile()) return '';
    if (stat.size > MAX_OUTPUT_CHARS) throw new Error('Codex returned an answer that is too large.');
    return fs.readFile(file, 'utf8');
  },
};
