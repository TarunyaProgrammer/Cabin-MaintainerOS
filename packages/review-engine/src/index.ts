import { GitService, resolveRepoPath } from '@cabin/git';
import { GitHubService } from '@cabin/github';
import { DiscussionSummary, PullRequest, RepositoryContext, WorkerLog } from '@cabin/shared';
import {
  CIWorker,
  DCOWorker,
  DiscussionWorker,
  GitHubWorker,
  GitWorker,
  MergeWorker,
  RepositoryContextWorker,
  WorkerResult,
} from '@cabin/workers';

export interface LoadedReview {
  pullRequest: PullRequest;
  headSha: string;
  discussionSummary: DiscussionSummary;
  repositoryContext: RepositoryContext;
  workerLogs: WorkerLog[];
  prCommitCount: number;
  /** Commits without a sign-off. Missing when they could not be checked. */
  unsignedCommitCount?: number;
}

export interface PrepareProgress {
  stepName: string;
  progress: number; // 0 to 100
  status: 'running' | 'success' | 'failed';
}

const NO_DISCUSSION: DiscussionSummary = {
  summary: 'Could not summarize discussions.',
  requestedChanges: [],
  questions: [],
  pendingReplies: [],
  resolvedDiscussions: 0,
  openConversations: 0,
  reviewsList: [],
};

function toLog(workerName: string, { status, durationMs, error }: WorkerResult<unknown>, output?: unknown): WorkerLog {
  return { workerName, status, durationMs, error, output };
}

async function fetchDetails(github: GitHubService, owner: string, repo: string, prNumber: number) {
  const result = await new GitHubWorker(github).run(owner, repo, prNumber);
  if (result.status === 'failed' || !result.data) {
    throw new Error(`Could not load ${owner}/${repo}#${prNumber}: ${result.error}`);
  }
  return { details: result.data, log: toLog('GitHubWorker', result) };
}

/** Everything the review page shows, from GitHub alone. Only the pull request itself is essential. */
export async function loadReview(
  github: GitHubService,
  owner: string,
  repoName: string,
  prNumber: number
): Promise<LoadedReview> {
  // Workers report failures instead of rejecting, so this one may run ahead
  const discussionRun = new DiscussionWorker(github).run(owner, repoName, prNumber);
  const { details, log } = await fetchDetails(github, owner, repoName, prNumber);
  const headSha: string = details.head.sha;

  const [ci, merge, dco, discussion, context] = await Promise.all([
    new CIWorker(github).run(owner, repoName, headSha),
    new MergeWorker().run(details),
    new DCOWorker(github).run(owner, repoName, prNumber, details.commits),
    discussionRun,
    new RepositoryContextWorker(github).run(owner, repoName, details.base.ref),
  ]);

  return {
    headSha,
    prCommitCount: details.commits,
    unsignedCommitCount: dco.status === 'success' ? dco.data?.unsignedCommits.length : undefined,
    pullRequest: {
      id: `${owner}/${repoName}/${prNumber}`,
      prNumber,
      repositoryId: `${owner}/${repoName}`,
      repoName,
      repoOwner: owner,
      title: details.title,
      author: details.user?.login || 'unknown',
      authorAvatarUrl: details.user?.avatar_url || undefined,
      requestedDate: details.created_at,
      labels: details.labels?.map((label: any) => label.name) || [],
      ciStatus: ci.data?.status || 'unknown',
      mergeConflictStatus: merge.data?.mergeable || 'unknown',
      dcoStatus: dco.data?.dcoStatus || 'unknown',
      lastUpdated: details.updated_at,
      aiStatus: 'pending',
      reviewStatus: 'pending',
      branchName: details.head.ref,
      targetBranch: details.base.ref,
      description: details.body || '',
      assignees: details.assignees?.map((assignee: any) => assignee.login) || [],
    },
    discussionSummary: discussion.data || NO_DISCUSSION,
    repositoryContext: context.data || { repoRules: [] },
    workerLogs: [
      log,
      toLog('CIWorker', ci, ci.data),
      toLog('MergeWorker', merge, merge.data),
      toLog('DCOWorker', dco, dco.data),
      toLog('DiscussionWorker', discussion, discussion.data),
      toLog('RepositoryContextWorker', context, context.data),
    ],
  };
}

/** Clones or updates the repository and checks out the pull request. Returns the folder. */
export async function prepareLocalCopy(
  git: GitService,
  github: GitHubService,
  reposRootDir: string,
  { owner, repoName, prNumber }: { owner: string; repoName: string; prNumber: number },
  onProgress: (progress: PrepareProgress) => void
): Promise<string> {
  const localPath = resolveRepoPath(reposRootDir, owner, repoName);
  try {
    onProgress({ stepName: 'Reading the pull request', progress: 10, status: 'running' });
    const { details } = await fetchDetails(github, owner, repoName, prNumber);

    onProgress({ stepName: 'Preparing local git repository', progress: 30, status: 'running' });
    const checkout = await new GitWorker(git).run(
      owner,
      repoName,
      localPath,
      prNumber,
      details.base.ref,
      details.head.sha
    );
    if (checkout.status === 'failed') throw new Error(checkout.error);
  } catch (err) {
    onProgress({ stepName: 'Could not prepare the local copy', progress: 100, status: 'failed' });
    throw err;
  }
  onProgress({ stepName: 'Local copy ready', progress: 100, status: 'success' });
  return localPath;
}
