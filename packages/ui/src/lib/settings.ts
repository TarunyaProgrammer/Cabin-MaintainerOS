import type { PublicSettings, SettingsUpdate } from '@cabin/shared';

export interface SettingsForm {
  githubToken: string;
  workspacePath: string;
  antigravityPath: string;
}

/** Only changed fields. A blank token field means "keep the saved one", so it is left out. */
export const buildSettingsUpdate = (current: PublicSettings, form: SettingsForm): SettingsUpdate => {
  const update: SettingsUpdate = {};
  const githubToken = form.githubToken.trim();
  const workspacePath = form.workspacePath.trim();
  const antigravityPath = form.antigravityPath.trim();
  if (githubToken) update.githubToken = githubToken;
  if (workspacePath !== current.workspacePath) update.workspacePath = workspacePath;
  if (antigravityPath !== current.antigravityPath) update.antigravityPath = antigravityPath;
  return update;
};
