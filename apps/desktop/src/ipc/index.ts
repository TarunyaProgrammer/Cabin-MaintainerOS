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
];

export function registerIpcHandlers(ctx: IpcContext): void {
  registrations.forEach((register) => register(ctx));
}
