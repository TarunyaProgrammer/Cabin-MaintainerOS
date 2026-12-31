import { z } from 'zod';
import { AssigneesSchema, LabelSchema, LabelsSchema, OwnerSchema, PrNumberSchema, RepoNameSchema } from '../validators';
import { getLocalReviewState } from '../review-history';
import { handle, IpcContext } from './context';

const repoArgs = z.tuple([OwnerSchema, RepoNameSchema]);
const pullArgs = z.tuple([OwnerSchema, RepoNameSchema, PrNumberSchema]);
const labelsArgs = z.tuple([OwnerSchema, RepoNameSchema, PrNumberSchema, LabelsSchema]);
const labelArgs = z.tuple([OwnerSchema, RepoNameSchema, PrNumberSchema, LabelSchema]);
const assigneesArgs = z.tuple([OwnerSchema, RepoNameSchema, PrNumberSchema, AssigneesSchema]);

export function registerGitHubHandlers(ctx: IpcContext): void {
  // Returns the cache at once and syncs in the background, unless forced
  handle(ctx, 'github:fetch-pending', z.tuple([z.boolean().optional()]), async (force) => {
    if (force) return ctx.sync.sync(true);
    const cached = await ctx.db.getCachedPullRequests();
    void ctx.sync.syncInBackground();
    return cached;
  });

  handle(ctx, 'github:add-labels', labelsArgs, async (owner, repo, prNumber, labels) =>
    (await ctx.getGitHub()).addLabels(owner, repo, prNumber, labels)
  );

  handle(ctx, 'github:remove-label', labelArgs, async (owner, repo, prNumber, labelName) =>
    (await ctx.getGitHub()).removeLabel(owner, repo, prNumber, labelName)
  );

  handle(ctx, 'github:add-assignees', assigneesArgs, async (owner, repo, prNumber, assignees) =>
    (await ctx.getGitHub()).addAssignees(owner, repo, prNumber, assignees)
  );

  handle(ctx, 'github:remove-assignees', assigneesArgs, async (owner, repo, prNumber, assignees) =>
    (await ctx.getGitHub()).removeAssignees(owner, repo, prNumber, assignees)
  );

  handle(ctx, 'github:fetch-pr-details', pullArgs, async (owner, repo, prNumber) => {
    const prDetails = await (await ctx.getGitHub()).fetchPRDetails(owner, repo, prNumber);
    return {
      id: `${owner}/${repo}/${prNumber}`,
      prNumber,
      repositoryId: `${owner}/${repo}`,
      repoName: repo,
      repoOwner: owner,
      title: prDetails.title,
      author: prDetails.user?.login || 'unknown',
      authorAvatarUrl: prDetails.user?.avatar_url || undefined,
      requestedDate: prDetails.created_at,
      labels: prDetails.labels?.map((l: any) => l.name) || [],
      ciStatus: 'unknown',
      mergeConflictStatus: 'unknown',
      dcoStatus: 'unknown',
      lastUpdated: prDetails.updated_at,
      aiStatus: 'pending',
      ...(await getLocalReviewState(ctx.db, owner, repo, prNumber)),
      branchName: prDetails.head.ref,
      targetBranch: prDetails.base.ref || 'main',
      description: prDetails.body || '',
      assignees: prDetails.assignees?.map((a: any) => a.login) || [],
    };
  });

  handle(ctx, 'github:get-repo-labels', repoArgs, async (owner, repo) =>
    (await ctx.getGitHub()).getRepoLabels(owner, repo)
  );

  handle(ctx, 'github:get-repo-assignees', repoArgs, async (owner, repo) =>
    (await ctx.getGitHub()).getRepoAssignees(owner, repo)
  );
}
