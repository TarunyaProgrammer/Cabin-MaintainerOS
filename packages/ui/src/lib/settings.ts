import type { AiToolId, AiToolPaths, PublicSettings, SettingsUpdate } from '@cabin/shared';
import { TOOL_IDS } from './ai';

export interface SettingsForm {
  githubToken: string;
  workspacePath: string;
  aiTool: AiToolId | null;
  /** Text of the custom path fields. Blank means "detect it". */
  aiToolPaths: AiToolPaths;
}

/** Only changed fields. A blank token field means "keep the saved one", so it is left out. */
export const buildSettingsUpdate = (current: PublicSettings, form: SettingsForm): SettingsUpdate => {
  const update: SettingsUpdate = {};
  const githubToken = form.githubToken.trim();
  const workspacePath = form.workspacePath.trim();
  if (githubToken) update.githubToken = githubToken;
  if (workspacePath !== current.workspacePath) update.workspacePath = workspacePath;
  if (form.aiTool !== current.aiTool) update.aiTool = form.aiTool;

  const paths: AiToolPaths = {};
  for (const tool of TOOL_IDS) {
    const path = form.aiToolPaths[tool]?.trim();
    if (path) paths[tool] = path;
  }
  if (TOOL_IDS.some((tool) => paths[tool] !== current.aiToolPaths[tool])) update.aiToolPaths = paths;
  return update;
};
