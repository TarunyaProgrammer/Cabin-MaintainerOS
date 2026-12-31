import * as fs from 'fs';
import * as path from 'path';
import { CheckoutResult, GitService } from '@cabin/git';
import { GitHubService, listFileNames, listRunsAwaitingApproval, readTextFile } from '@cabin/github';
import { CheckStatus, DiscussionSummary, RepositoryContext } from '@cabin/shared';

const MAX_LISTED_COMMITS = 250; // GitHub returns no more for one pull request
const MAX_CONTRIBUTING_CHARS = 300;

// Base Worker Interface
export interface WorkerResult<T> {
  status: 'success' | 'failed';
  durationMs: number;
  data?: T;
  error?: string;
}

// 1. Git Worker
export class GitWorker {
  constructor(private gitService: GitService) {}

  async run(
    owner: string,
    repoName: string,
    localPath: string,
    prNumber: number,
    targetBranch: string,
    expectedHeadSha?: string
  ): Promise<WorkerResult<{ localPath: string } & CheckoutResult>> {
    const startTime = Date.now();
    try {
      if (fs.existsSync(path.join(localPath, '.git'))) {
        await this.gitService.fetchLatest(localPath);
      } else {
        await this.gitService.cloneRepository(owner, repoName, localPath);
      }

      const checkout = await this.gitService.checkoutPullRequest(localPath, prNumber, targetBranch, expectedHeadSha);

      return {
        status: 'success',
        durationMs: Date.now() - startTime,
        data: { localPath, ...checkout },
      };
    } catch (err: any) {
      return {
        status: 'failed',
        durationMs: Date.now() - startTime,
        error: `GitWorker failed: ${err.message}`,
      };
    }
  }
}

// 2. GitHub Worker
export class GitHubWorker {
  constructor(private githubService: GitHubService) {}

  async run(owner: string, repo: string, prNumber: number): Promise<WorkerResult<any>> {
    const startTime = Date.now();
    try {
      const details = await this.githubService.fetchPRDetails(owner, repo, prNumber);

      return {
        status: 'success',
        durationMs: Date.now() - startTime,
        data: details,
      };
    } catch (err: any) {
      return {
        status: 'failed',
        durationMs: Date.now() - startTime,
        error: `GitHubWorker failed: ${err.message}`,
      };
    }
  }
}

export interface CIDetail {
  type: 'check_run' | 'commit_status';
  name: string;
  status: string;
  conclusion: string;
  url?: string;
}

// Most severe first: the overall status is the worst one seen.
const CI_SEVERITY: CheckStatus[] = ['failed', 'pending', 'unknown', 'passed'];

function worstStatus(a: CheckStatus, b: CheckStatus): CheckStatus {
  return CI_SEVERITY.indexOf(a) <= CI_SEVERITY.indexOf(b) ? a : b;
}

function checkRunStatus(status: string, conclusion: string | null): CheckStatus {
  if (status !== 'completed') return 'pending';
  switch (conclusion) {
    case 'success':
    case 'neutral':
    case 'skipped':
      return 'passed';
    case 'failure':
    case 'timed_out':
    case 'cancelled':
    case 'startup_failure':
      return 'failed';
    // action_required waits for a maintainer; stale means GitHub gave up on a run that never finished.
    case 'action_required':
    case 'stale':
      return 'pending';
    default:
      return 'unknown';
  }
}

function commitStateStatus(state: string): CheckStatus {
  if (state === 'success') return 'passed';
  if (state === 'failure' || state === 'error') return 'failed';
  if (state === 'pending') return 'pending';
  return 'unknown';
}

// 3. CI Worker
export class CIWorker {
  constructor(private githubService: GitHubService) {}

  async run(owner: string, repo: string, sha: string): Promise<WorkerResult<{ status: CheckStatus; details: CIDetail[] }>> {
    const startTime = Date.now();
    try {
      const { client } = this.githubService;
      let heldRunsError: string | undefined;
      const [{ checks, status }, heldRuns] = await Promise.all([
        this.githubService.fetchPRChecks(owner, repo, sha),
        listRunsAwaitingApproval(client, { owner, repo }, sha).catch((err: Error) => {
          heldRunsError = `Could not check for workflow runs that need approval: ${err.message}`;
          return [];
        }),
      ]);
      const details: CIDetail[] = [];

      let finalStatus: CheckStatus = 'passed';

      // 1. Evaluate check runs
      if (checks.check_runs && checks.check_runs.length > 0) {
        for (const run of checks.check_runs) {
          details.push({
            type: 'check_run',
            name: run.name,
            status: run.status,
            conclusion: run.conclusion || 'no conclusion',
            url: run.html_url || undefined,
          });
          finalStatus = worstStatus(finalStatus, checkRunStatus(run.status, run.conclusion));
        }
      }

      // 2. Evaluate combined status
      if (status.statuses && status.statuses.length > 0) {
        for (const st of status.statuses) {
          details.push({
            type: 'commit_status',
            name: st.context,
            status: st.state,
            conclusion: st.state,
            url: st.target_url || undefined,
          });
          finalStatus = worstStatus(finalStatus, commitStateStatus(st.state));
        }
      }

      // 3. Held runs report no checks, so the others alone must not look like a pass
      if (heldRuns.length > 0) {
        details.push({
          type: 'check_run',
          name: `${heldRuns.length} workflow run${heldRuns.length === 1 ? '' : 's'} waiting for approval`,
          status: 'pending',
          conclusion: 'action_required',
        });
        finalStatus = worstStatus(finalStatus, 'pending');
      } else if (heldRunsError) {
        finalStatus = worstStatus(finalStatus, 'unknown');
      }

      if (details.length === 0) {
        finalStatus = 'unknown';
        details.push({
          type: 'commit_status',
          name: 'No CI workflows or commit statuses reported.',
          status: 'unknown',
          conclusion: 'unknown',
        });
      }

      return {
        status: heldRunsError ? 'failed' : 'success',
        durationMs: Date.now() - startTime,
        data: { status: finalStatus, details },
        error: heldRunsError,
      };
    } catch (err: any) {
      return {
        status: 'failed',
        durationMs: Date.now() - startTime,
        error: `CIWorker failed: ${err.message}`,
      };
    }
  }
}

// 4. Merge Worker
export class MergeWorker {
  constructor() {}

  async run(prDetail: any): Promise<WorkerResult<{ mergeable: CheckStatus; reason?: string }>> {
    const startTime = Date.now();
    try {
      const mergeable = prDetail.mergeable;
      const mergeableState = prDetail.mergeable_state;

      let status: CheckStatus = 'unknown';
      let reason = '';

      if (mergeable === true) {
        status = 'passed';
      } else if (mergeable === false) {
        status = 'failed';
        reason = `PR is currently in state '${mergeableState}' (possible conflicts).`;
      } else {
        status = 'pending';
        reason = 'GitHub is calculating mergeability.';
      }

      return {
        status: 'success',
        durationMs: Date.now() - startTime,
        data: { mergeable: status, reason },
      };
    } catch (err: any) {
      return {
        status: 'failed',
        durationMs: Date.now() - startTime,
        error: `MergeWorker failed: ${err.message}`,
      };
    }
  }
}

function hasSignOff(message: string): boolean {
  return message.split(/\r?\n/).some((line) => {
    const trailer = /^Signed-off-by:(.*)$/i.exec(line.trimEnd());
    const identity = trailer && /^([^<>]+)<[^<>\s@]+@[^<>\s@]+>$/.exec(trailer[1].trim());
    return Boolean(identity && identity[1].trim());
  });
}

// 5. DCO Worker
export class DCOWorker {
  constructor(private githubService: GitHubService) {}

  async run(
    owner: string,
    repo: string,
    prNumber: number,
    commitCount: number
  ): Promise<WorkerResult<{ dcoStatus: CheckStatus; unsignedCommits: string[] }>> {
    const startTime = Date.now();
    try {
      if (commitCount > MAX_LISTED_COMMITS) {
        throw new Error(`the pull request has ${commitCount} commits, and GitHub lists only ${MAX_LISTED_COMMITS}`);
      }
      const commits = await this.githubService.fetchPRCommits(owner, repo, prNumber);
      const authoredCommits = commits.filter((commit) => commit.parents.length < 2);
      const unsignedCommits = authoredCommits
        .filter(({ commit }) => !hasSignOff(commit.message))
        .map(
          ({ sha, commit }) =>
            `${sha.substring(0, 7)}: ${commit.message.split('\n', 1)[0]} (Author: ${commit.author?.name ?? 'unknown'})`
        );

      let dcoStatus: CheckStatus = 'passed';
      if (authoredCommits.length === 0) dcoStatus = 'unknown';
      else if (unsignedCommits.length > 0) dcoStatus = 'failed';

      return {
        status: 'success',
        durationMs: Date.now() - startTime,
        data: {
          dcoStatus,
          unsignedCommits,
        },
      };
    } catch (err: any) {
      return {
        status: 'failed',
        durationMs: Date.now() - startTime,
        data: { dcoStatus: 'unknown', unsignedCommits: [] },
        error: `DCOWorker failed: ${err.message}`,
      };
    }
  }
}

// 6. Discussion Worker
export class DiscussionWorker {
  constructor(private githubService: GitHubService) {}

  async run(owner: string, repo: string, prNumber: number): Promise<WorkerResult<DiscussionSummary>> {
    const startTime = Date.now();
    try {
      const [{ reviewComments, issueComments, reviews }, threads] = await Promise.all([
        this.githubService.fetchPRComments(owner, repo, prNumber),
        this.githubService.fetchReviewThreads(owner, repo, prNumber),
      ]);

      const requestedChanges: string[] = [];
      const questions: string[] = [];
      const pendingReplies: string[] = [];
      const resolvedCount = threads.filter((thread) => thread.isResolved).length;
      const openCount = threads.length - resolvedCount;

      // Each reviewer's latest verdict; plain comments do not change it.
      const latestVerdicts = new Map<string, (typeof reviews)[number]>();
      const reviewsList: any[] = [];
      for (const rev of reviews) {
        reviewsList.push({
          reviewer: rev.user?.login || 'unknown',
          state: rev.state,
          submittedAt: rev.submitted_at,
          body: rev.body || undefined
        });
        if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(rev.state)) {
          const reviewer = rev.user?.login ?? `deleted-user-review-${rev.id}`;
          const previous = latestVerdicts.get(reviewer);
          if (!previous || (rev.submitted_at ?? '') >= (previous.submitted_at ?? '')) {
            latestVerdicts.set(reviewer, rev);
          }
        }
      }
      for (const rev of latestVerdicts.values()) {
        if (rev.state === 'CHANGES_REQUESTED') {
          requestedChanges.push(`Review by ${rev.user?.login || 'unknown'}: ${rev.body || 'Please make fixes.'}`);
        }
      }

      // Analyze comments for questions
      // Simple heuristic for phase 1: look for question marks in recent comments
      const allComments = [...reviewComments, ...issueComments];
      for (const comment of allComments) {
        const body = comment.body || '';
        
        // Count comments containing '?' as questions
        if (body.includes('?')) {
          questions.push(`${comment.user?.login}: ${body}`);
        }
      }

      const summary = `The PR has ${allComments.length} total comments across ${reviews.length} reviews. ` +
        (requestedChanges.length > 0 ? `${requestedChanges.length} changes have been requested.` : 'No active changes are currently requested in reviews.');

      return {
        status: 'success',
        durationMs: Date.now() - startTime,
        data: {
          summary,
          requestedChanges,
          questions,
          pendingReplies,
          resolvedDiscussions: resolvedCount,
          openConversations: openCount,
          reviewsList,
        },
      };
    } catch (err: any) {
      return {
        status: 'failed',
        durationMs: Date.now() - startTime,
        error: `DiscussionWorker failed: ${err.message}`,
      };
    }
  }
}

// 7. Repository Context Worker
export class RepositoryContextWorker {
  constructor(private githubService: GitHubService) {}

  /** Reads the base branch, so a pull request cannot change the rules it is measured by. */
  async run(owner: string, repo: string, baseBranch: string): Promise<WorkerResult<RepositoryContext>> {
    const startTime = Date.now();
    try {
      const { client } = this.githubService;
      const ref = { owner, repo };
      const listFolder = async (folder: string) =>
        (await listFileNames(client, ref, baseBranch, folder)).map((name) => (folder ? `${folder}/${name}` : name));
      const paths = (await Promise.all(['.github', ''].map(listFolder))).flat();
      const read = async (pattern: RegExp) => {
        const path = paths.find((candidate) => pattern.test(candidate));
        return path ? readTextFile(client, ref, baseBranch, path) : undefined;
      };

      const [contributing, prTemplate, packageJson] = await Promise.all([
        read(/^(\.github\/)?contributing(\.md)?$/i),
        read(/^(\.github\/)?pull_request_template(\.md)?$/i),
        read(/^package\.json$/),
      ]);

      const repoRules: string[] = [];
      if (packageJson) {
        try {
          const pkg = JSON.parse(packageJson);
          if (pkg.scripts) {
            repoRules.push(`npm scripts found: ${Object.keys(pkg.scripts).join(', ')}`);
          }
        } catch {}
      }

      return {
        status: 'success',
        durationMs: Date.now() - startTime,
        data: {
          contributing: contributing ? `${contributing.substring(0, MAX_CONTRIBUTING_CHARS)}...` : undefined,
          prTemplate,
          repoRules,
        },
      };
    } catch (err: any) {
      return {
        status: 'failed',
        durationMs: Date.now() - startTime,
        error: `RepositoryContextWorker failed: ${err.message}`,
      };
    }
  }
}
