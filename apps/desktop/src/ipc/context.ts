import { ipcMain, IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import { CabinDatabase } from '@cabin/database';
import { GitHubService } from '@cabin/github';
import { ActivityService } from '../activity-service';
import { ContributorService } from '../contributor-service';
import { InboxService } from '../inbox-service';
import { IssueService } from '../issue-service';
import { RepoRulesService } from '../repo-rules-service';
import { SettingsService } from '../settings-service';
import { SyncService } from '../sync-service';
import { AutoAssignService } from '../auto-assign/auto-assign-service';
import { AutomationService } from '../automation/automation-service';
import { WorkspaceServices } from '../workspace-setup';
import { ReviewQueueService } from '../review-queue/review-queue-service';
import { WritingStyleService } from '../writing-style-service';

export interface IpcContext extends WorkspaceServices {
  db: CabinDatabase;
  settings: SettingsService;
  sync: SyncService;
  inbox: InboxService;
  contributors: ContributorService;
  issues: IssueService;
  automation: AutomationService;
  reviews: ReviewQueueService;
  writingStyle: WritingStyleService;
  repoRules: RepoRulesService;
  activity: ActivityService;
  autoAssign: AutoAssignService;
  reposDir: string;
  /** Returns one shared client per token. Throws when no token is saved. */
  getGitHub(): Promise<GitHubService>;
  /** Sends an event to the UI, if its window is open. */
  send(channel: string, payload: unknown): void;
  isTrustedSender(event: IpcMainInvokeEvent): boolean;
}

/** Registers an IPC handler that rejects foreign senders and invalid arguments. */
export function handle<Args extends z.ZodType<any[]>>(
  ctx: IpcContext,
  channel: string,
  argsSchema: Args,
  handler: (...args: z.output<Args>) => unknown
): void {
  ipcMain.handle(channel, async (event, ...rawArgs) => {
    if (!ctx.isTrustedSender(event)) {
      throw new Error(`Blocked ${channel}: untrusted sender`);
    }
    const parsed = argsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      throw new Error(`Invalid arguments for ${channel}: ${parsed.error.issues[0].message}`);
    }
    return handler(...parsed.data);
  });
}
