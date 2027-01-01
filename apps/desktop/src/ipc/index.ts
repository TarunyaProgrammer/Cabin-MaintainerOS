import { IpcContext } from './context';
import { registerSettingsHandlers } from './settings';
import { registerReviewHandlers } from './reviews';
import { registerAiHandlers } from './ai';
import { registerGitHubHandlers } from './github';
import { registerInboxHandlers } from './inbox';
import { registerUtilHandlers } from './util';
import { registerContributorHandlers } from './contributors';
import { registerAutomationHandlers } from './automation';
import { registerWorkspaceHandlers } from './workspace';
import { registerIssueHandlers } from './issues';
import { registerReviewJobHandlers } from './review-jobs';
import { registerRepoRulesHandlers } from './repo-rules';
import { registerActivityHandlers } from './activity';
import { registerAutoAssignHandlers } from './auto-assign';

const registrations: ((ctx: IpcContext) => void)[] = [
  registerSettingsHandlers,
  registerReviewHandlers,
  registerAiHandlers,
  registerGitHubHandlers,
  registerInboxHandlers,
  registerUtilHandlers,
  registerContributorHandlers,
  registerAutomationHandlers,
  registerWorkspaceHandlers,
  registerIssueHandlers,
  registerReviewJobHandlers,
  registerRepoRulesHandlers,
  registerActivityHandlers,
  registerAutoAssignHandlers,
];

export function registerIpcHandlers(ctx: IpcContext): void {
  registrations.forEach((register) => register(ctx));
}
