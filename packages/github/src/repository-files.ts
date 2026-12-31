import type { Octokit } from 'octokit';
import type { RepoRef } from '@cabin/shared';

/** Names of the files in one directory of a branch. Empty when the directory does not exist. */
export async function listFileNames(
  client: Octokit,
  { owner, repo }: RepoRef,
  branch: string,
  directory: string
): Promise<string[]> {
  try {
    const { data } = await client.request('GET /repos/{owner}/{repo}/contents/{path}', {
      owner,
      repo,
      path: directory,
      ref: branch,
    });
    return Array.isArray(data) ? data.filter((entry) => entry.type !== 'dir').map((entry) => entry.name) : [];
  } catch (err: any) {
    if (err?.status === 404) return [];
    throw err;
  }
}

export async function readTextFile(
  client: Octokit,
  { owner, repo }: RepoRef,
  branch: string,
  path: string
): Promise<string> {
  const { data } = await client.request('GET /repos/{owner}/{repo}/contents/{path}', {
    owner,
    repo,
    path,
    ref: branch,
    headers: { accept: 'application/vnd.github.raw+json' },
  });
  return String(data);
}
