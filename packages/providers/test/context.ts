import type { ReviewContext } from '@cabin/github';
import { parseDiff } from '../../github/src/pull-diff';

/** Lines starting with "+" are new, those with "-" are removed and all others are unchanged. */
export function makeDiff(path: string, rows: string[]): string {
  const count = (sign: string) => rows.filter((row) => !row.startsWith(sign)).length;
  const body = rows.map((row) => (/^[+-]/.test(row) ? row : ` ${row}`));
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -1,${count('+')} +1,${count('-')} @@`, ...body].join('\n');
}

export function makeContext(diff: string, extra: Partial<ReviewContext> = {}): ReviewContext {
  return {
    headSha: 'head', diff, incomplete: false, changes: parseDiff(diff), title: 'Change', body: '', author: 'ann', issues: [],
    files: [], discussion: [], failedChecks: [], contributing: '', paths: [], leftOut: [], readFiles: async () => [], ...extra,
  };
}
