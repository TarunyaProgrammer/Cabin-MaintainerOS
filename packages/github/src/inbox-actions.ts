import type { Octokit } from 'octokit';
import type { ActionResult, CheckStatus, InboxItem, MergeMethod, PinnedPullRef } from '@cabin/shared';
import { ACTOR_FIELDS, actorLogin, errorMessage, nodesOf } from './common';
import {
  HEAD_CHECKS_FIELDS,
  headCiStatus,
  isDependencyBot,
  listRunsAwaitingApproval,
  mapMergeability,
  REVIEW_FIELDS,
  summarizeReviews,
} from './inbox';

export const MAX_BULK_MERGES = 25;

const MERGEABILITY_ATTEMPTS = 6;
const MERGEABILITY_DELAY_MS = 1500;
const RERUNNABLE_CONCLUSIONS = ['failure', 'timed_out', 'cancelled'];

const PULL_STATE_QUERY = `
  query CabinPullState($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      squashMergeAllowed
      mergeCommitAllowed
      rebaseMergeAllowed
      pullRequest(number: $number) {
        state
        isDraft
        mergeable
        headRefOid
        baseRefName
        author { ${ACTOR_FIELDS} }
        ${REVIEW_FIELDS}
        ${HEAD_CHECKS_FIELDS}
      }
    }
  }
`;

interface PullState {
  author: string;
  isDraft: boolean;
  baseRef: string;
  mergeable: InboxItem['mergeable'];
  ciStatus: CheckStatus;
  hasChecks: boolean;
  reviewDecision: InboxItem['reviewDecision'];
  allowedMethods: MergeMethod[];
}

/** An expected refusal. Its message is shown to the maintainer as it is. */
class Refusal extends Error {}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Turns whatever `action` throws into a failed result, so callers always get an answer. */
async function toResult(pinned: PinnedPullRef, action: () => Promise<string>): Promise<ActionResult> {
  const ref = { owner: pinned.owner, repo: pinned.repo, number: pinned.number };
  try {
    return { ref, ok: true, message: await action() };
  } catch (err) {
    const message = errorMessage(err);
    return { ref, ok: false, message: err instanceof Refusal ? message : `GitHub request failed: ${message}` };
  }
}

/** Reads the PR and refuses unless it is open and still at the commit the maintainer saw. */
async function readPinnedPull(client: Octokit, pinned: PinnedPullRef): Promise<PullState> {
  const { owner, repo, number } = pinned;
  const { repository } = await client.graphql<{ repository: any }>(PULL_STATE_QUERY, { owner, repo, number });
  const pull = repository?.pullRequest;
  if (!pull) throw new Refusal(`Pull request ${owner}/${repo}#${number} was not found.`);
  if (pull.state === 'MERGED') throw new Refusal('This pull request is already merged.');
  if (pull.state !== 'OPEN') throw new Refusal('This pull request is closed.');
  if (pull.headRefOid !== pinned.expectedHeadSha) {
    throw new Refusal(
      `New commits were pushed (${pinned.expectedHeadSha.slice(0, 7)} is now ${pull.headRefOid.slice(0, 7)}). Look at them, then try again.`
    );
  }

  const allowedMethods: MergeMethod[] = [];
  if (repository.squashMergeAllowed) allowedMethods.push('squash');
  if (repository.mergeCommitAllowed) allowedMethods.push('merge');
  if (repository.rebaseMergeAllowed) allowedMethods.push('rebase');
  return {
    author: actorLogin(pull.author),
    isDraft: pull.isDraft,
    baseRef: pull.baseRefName,
    mergeable: mapMergeability(pull.mergeable),
    ciStatus: headCiStatus(pull),
    hasChecks: !!nodesOf(pull.headCommit)[0]?.commit?.statusCheckRollup,
    reviewDecision: summarizeReviews(pull).decision,
    allowedMethods,
  };
}

/** Sends one POST per run. Throws when any of them failed, and says how many went through. */
async function postToRuns(
  client: Octokit,
  { owner, repo }: PinnedPullRef,
  runIds: number[],
  route: 'POST /repos/{owner}/{repo}/actions/runs/{run_id}/approve' | 'POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs',
  verb: string
): Promise<string> {
  const failures: string[] = [];
  for (const run_id of runIds) {
    try {
      await client.request(route, { owner, repo, run_id });
    } catch (err) {
      const message = errorMessage(err);
      failures.push(
        /not from a fork/i.test(message)
          ? `run ${run_id} is not from a fork, so it can only be approved on GitHub (${message})`
          : `run ${run_id}: ${message}`
      );
    }
  }
  const summary = `${verb} ${runIds.length - failures.length} of ${runIds.length} workflow run${runIds.length === 1 ? '' : 's'}.`;
  if (failures.length > 0) throw new Refusal(`${summary} Failed: ${failures.join('; ')}`);
  return summary;
}

/** Starts the workflow runs GitHub holds for exactly the pinned commit. */
export function approveWorkflowRuns(client: Octokit, pinned: PinnedPullRef): Promise<ActionResult> {
  return toResult(pinned, async () => {
    await readPinnedPull(client, pinned);
    const runs = await listRunsAwaitingApproval(client, pinned, pinned.expectedHeadSha);
    if (runs.length === 0) throw new Refusal('No workflow runs are waiting for approval on this commit.');
    return postToRuns(
      client,
      pinned,
      runs.map((run) => run.id),
      'POST /repos/{owner}/{repo}/actions/runs/{run_id}/approve',
      'Approved'
    );
  });
}

/** Re-runs the failed jobs of the newest run of each workflow for the pinned commit. */
export function rerunFailedRuns(client: Octokit, pinned: PinnedPullRef): Promise<ActionResult> {
  return toResult(pinned, async () => {
    await readPinnedPull(client, pinned);
    const { data } = await client.request('GET /repos/{owner}/{repo}/actions/runs', {
      owner: pinned.owner,
      repo: pinned.repo,
      head_sha: pinned.expectedHeadSha,
      per_page: 100,
    });

    // An older run of the same workflow was superseded, so re-running it could cancel the newer one
    const newest = new Map<string, (typeof data.workflow_runs)[number]>();
    for (const run of data.workflow_runs) {
      if (run.head_sha !== pinned.expectedHeadSha) continue;
      const key = `${run.workflow_id} ${run.event}`;
      if (run.id > (newest.get(key)?.id ?? 0)) newest.set(key, run);
    }
    const failed = [...newest.values()].filter((run) => RERUNNABLE_CONCLUSIONS.includes(run.conclusion || ''));
    if (failed.length === 0) {
      throw new Refusal('No failed GitHub Actions runs on this commit. A failing check may come from another service.');
    }
    return postToRuns(
      client,
      pinned,
      failed.map((run) => run.id),
      'POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs',
      'Restarted'
    );
  });
}

interface MergeOptions {
  method: MergeMethod;
  allowWithoutChecks: boolean;
  dependencyBotsOnly: boolean;
  sleep: (ms: number) => Promise<void>;
}

async function merge(client: Octokit, pinned: PinnedPullRef, options: MergeOptions): Promise<string> {
  const { method, allowWithoutChecks, dependencyBotsOnly, sleep } = options;

  let pull = await readPinnedPull(client, pinned);
  if (dependencyBotsOnly && !isDependencyBot(pull.author)) {
    throw new Refusal(`Opened by ${pull.author}. Only dependency bot pull requests can be merged in bulk.`);
  }
  // GitHub computes mergeability on demand, e.g. after another merge into the same branch
  for (let attempt = 1; pull.mergeable === 'unknown' && attempt < MERGEABILITY_ATTEMPTS; attempt++) {
    await sleep(MERGEABILITY_DELAY_MS);
    pull = await readPinnedPull(client, pinned);
  }

  if (pull.isDraft) throw new Refusal('This pull request is still a draft.');
  if (pull.reviewDecision === 'changes_requested') {
    throw new Refusal('Changes were requested. Approve the pull request or dismiss that review first.');
  }
  if (pull.mergeable === 'conflicting') throw new Refusal(`This pull request conflicts with ${pull.baseRef}.`);
  if (pull.mergeable === 'unknown') {
    throw new Refusal('GitHub is still checking whether this can be merged. Try again in a minute.');
  }
  if (!pull.allowedMethods.includes(method)) {
    throw new Refusal(
      `This repository does not allow the "${method}" merge method. Allowed: ${pull.allowedMethods.join(', ') || 'none'}.`
    );
  }
  if (pull.ciStatus === 'failed') throw new Refusal('CI failed on this commit.');
  if (pull.ciStatus === 'pending') throw new Refusal('CI has not finished on this commit.');

  const held = await listRunsAwaitingApproval(client, pinned, pinned.expectedHeadSha);
  if (held.length > 0) throw new Refusal('Workflow runs on this commit are still waiting for approval.');

  if (pull.ciStatus === 'unknown') {
    if (pull.hasChecks) throw new Refusal('Cabin could not read the result of every check. Merge it on GitHub instead.');
    if (!allowWithoutChecks) throw new Refusal('No checks ran on this commit. Confirm that you want to merge without them.');
  }

  try {
    await client.request('PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge', {
      owner: pinned.owner,
      repo: pinned.repo,
      pull_number: pinned.number,
      merge_method: method,
      sha: pinned.expectedHeadSha,
    });
  } catch (err: any) {
    if (err?.status === 409) throw new Refusal(`The branch changed while merging, so nothing was merged: ${errorMessage(err)}`);
    if (err?.status === 405) throw new Refusal(`GitHub does not allow this merge: ${errorMessage(err)}`);
    throw err;
  }
  return `Merged into ${pull.baseRef} (${method}).`;
}

export function mergePullRequest(
  client: Octokit,
  pinned: PinnedPullRef,
  method: MergeMethod,
  allowWithoutChecks: boolean = false,
  sleep: (ms: number) => Promise<void> = wait
): Promise<ActionResult> {
  return toResult(pinned, () => merge(client, pinned, { method, allowWithoutChecks, dependencyBotsOnly: false, sleep }));
}

/** Merges dependency bot PRs one after another. A failed one does not stop the rest. */
export async function mergeMany(
  client: Octokit,
  pinned: PinnedPullRef[],
  method: MergeMethod,
  sleep: (ms: number) => Promise<void> = wait
): Promise<ActionResult[]> {
  const results: ActionResult[] = [];
  for (const ref of pinned) {
    results.push(
      await toResult(ref, () => {
        if (pinned.length > MAX_BULK_MERGES) {
          throw new Refusal(`Nothing was merged: at most ${MAX_BULK_MERGES} pull requests can be merged at once.`);
        }
        return merge(client, ref, { method, allowWithoutChecks: false, dependencyBotsOnly: true, sleep });
      })
    );
  }
  return results;
}
