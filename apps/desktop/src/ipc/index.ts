import { IpcContext } from './context';
import { registerSettingsHandlers } from './settings';
import { registerReviewHandlers } from './reviews';
import { registerGitHubHandlers } from './github';
import { registerInboxHandlers } from './inbox';
import { registerUtilHandlers } from './util';
import { registerContributorHandlers } from './contributors';

const registrations: ((ctx: IpcContext) => void)[] = [
  registerSettingsHandlers,
  registerReviewHandlers,
  registerGitHubHandlers,
  registerInboxHandlers,
  registerUtilHandlers,
  registerContributorHandlers,
];

export function registerIpcHandlers(ctx: IpcContext): void {
  registrations.forEach((register) => register(ctx));
}
