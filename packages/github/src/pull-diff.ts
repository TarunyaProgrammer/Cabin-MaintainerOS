import type { Octokit } from 'octokit';
import type { ItemRef } from '@cabin/shared';

const FILES_PAGE_SIZE = 100;
const MAX_FILE_PAGES = 30; // GitHub lists at most 3000 files
const MAX_ATTEMPTS = 2;

export interface PullDiff {
  diff: string;
  /** The commit the diff belongs to. */
  headSha: string;
  /** True when GitHub withheld the changes of some files. */
  incomplete: boolean;
}

interface ChangedFile {
  filename: string;
  previous_filename?: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
}

export interface DiffLine {
  /** Line in the new version. For a removed line, the line that now stands in its place. */
  line: number;
  kind: 'added' | 'removed' | 'context';
  text: string;
}

export interface FileChange {
  /** Path in the new version, or the old one of a deleted file. */
  path: string;
  isDeleted: boolean;
  lines: DiffLine[];
}

const isPureRename = (file: ChangedFile) => file.status === 'renamed' && file.changes === 0;

function toFileDiff(file: ChangedFile): string {
  const before = file.previous_filename ?? file.filename;
  const header = `diff --git a/${before} b/${file.filename}`;
  if (!file.patch) return `${header}\nrename from ${before}\nrename to ${file.filename}`;
  const from = file.status === 'added' ? '/dev/null' : `a/${before}`;
  const to = file.status === 'removed' ? '/dev/null' : `b/${file.filename}`;
  return `${header}\n--- ${from}\n+++ ${to}\n${file.patch}`;
}

/** Joins the patches of single files. Files without one come first, so a later size limit cannot hide them. */
export function joinPatches(files: ChangedFile[], totalFiles: number): Pick<PullDiff, 'diff' | 'incomplete'> {
  const readable = files.filter((file) => file.patch || isPureRename(file));
  const withheld = files.filter((file) => !readable.includes(file));
  const notes = withheld.map(
    (file) => `${file.filename} (${file.status}, +${file.additions} -${file.deletions}): changes not included`
  );
  if (totalFiles > files.length) notes.push(`${totalFiles - files.length} more files are not listed`);
  return {
    diff: [...notes, ...readable.map(toFileDiff)].join('\n'),
    incomplete: notes.length > 0,
  };
}

/** Reads the changes of a pull request without a clone. */
export async function fetchPullDiff(client: Octokit, ref: ItemRef, signal?: AbortSignal): Promise<PullDiff> {
  const pull = { owner: ref.owner, repo: ref.repo, pull_number: ref.number };

  const readPull = async () => {
    const { data } = await client.request('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
      ...pull,
      request: { signal },
    });
    return { headSha: data.head.sha, changedFiles: data.changed_files };
  };

  const readFiles = async (totalFiles: number) => {
    const files: ChangedFile[] = [];
    for (let page = 1; page <= MAX_FILE_PAGES; page++) {
      const { data } = await client.request('GET /repos/{owner}/{repo}/pulls/{pull_number}/files', {
        ...pull,
        per_page: FILES_PAGE_SIZE,
        page,
        request: { signal },
      });
      files.push(...data);
      if (data.length < FILES_PAGE_SIZE) break;
    }
    return joinPatches(files, totalFiles);
  };

  const readDiff = async (totalFiles: number) => {
    try {
      const { data } = await client.request('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
        ...pull,
        headers: { accept: 'application/vnd.github.diff' },
        request: { signal, retries: 0 }, // Octokit would repeat a refusal for 14 seconds
      });
      return { diff: String(data), incomplete: false };
    } catch (err: any) {
      // 406 means too large, and 5xx that the diff took GitHub too long
      if (signal?.aborted || !(err?.status === 406 || err?.status >= 500)) throw err;
      return readFiles(totalFiles);
    }
  };

  let before = await readPull();
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const content = await readDiff(before.changedFiles);
    const after = await readPull();
    if (after.headSha === before.headSha) return { ...content, headSha: after.headSha };
    before = after;
  }
  throw new Error(`Pull request #${ref.number} received new commits while its changes were being read. Try again.`);
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\' };

/** Git quotes unusual names and writes their bytes as octal numbers. */
function readPath(raw: string): string | null {
  let name = raw.replace(/\t$/, '');
  if (name.startsWith('"') && name.endsWith('"')) {
    const bytes = name.slice(1, -1).replace(/\\([0-7]{3})|\\(.)|[^\\]+/g, (part, octal, escaped) => {
      if (octal) return String.fromCharCode(parseInt(octal, 8));
      return escaped ? (ESCAPES[escaped] ?? escaped) : Buffer.from(part, 'utf8').toString('latin1');
    });
    name = Buffer.from(bytes, 'latin1').toString('utf8');
  }
  return name === '/dev/null' ? null : name.replace(/^[ab]\//, '');
}

/** The changed parts of each file. Counts lines as the hunk headers say, so file content cannot pose as a header. */
export function parseDiff(diff: string): FileChange[] {
  const changes: FileChange[] = [];
  let oldPath: string | null = null;
  let current: FileChange | null = null;
  let line = 0;
  let oldLeft = 0;
  let newLeft = 0;

  for (const row of diff.split('\n')) {
    if (current && (oldLeft > 0 || newLeft > 0)) {
      const text = row.slice(1).replace(/\r$/, '');
      if (row.startsWith('+')) {
        current.lines.push({ line: line++, kind: 'added', text });
        newLeft--;
      } else if (row.startsWith('-')) {
        current.lines.push({ line, kind: 'removed', text });
        oldLeft--;
      } else if (!row.startsWith('\\')) {
        current.lines.push({ line: line++, kind: 'context', text });
        oldLeft--;
        newLeft--;
      }
      continue;
    }
    if (row.startsWith('diff --git ')) {
      current = null;
      oldPath = null;
    } else if (row.startsWith('--- ')) {
      oldPath = readPath(row.slice(4));
    } else if (row.startsWith('+++ ')) {
      const newPath = readPath(row.slice(4));
      current = { path: newPath ?? oldPath ?? '', isDeleted: newPath === null, lines: [] };
      changes.push(current);
    } else {
      const hunk = current && HUNK.exec(row);
      if (!hunk) continue;
      oldLeft = Number(hunk[1] ?? 1);
      line = Number(hunk[2]);
      newLeft = Number(hunk[3] ?? 1);
    }
  }
  return changes;
}
