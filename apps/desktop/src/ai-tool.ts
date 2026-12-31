import { locateTool } from '@cabin/providers';
import { AiToolId } from '@cabin/shared';
import { SettingsService } from './settings-service';

export interface ResolvedTool {
  tool: AiToolId;
  executablePath: string;
}

/** The requested tool, or else the default one. Rejects when AI is off or the tool is missing. */
export async function resolveAiTool(
  settings: Pick<SettingsService, 'getAiSettings'>,
  requested?: AiToolId
): Promise<ResolvedTool> {
  const { aiTool, aiToolPaths } = await settings.getAiSettings();
  if (!aiTool) throw new Error('AI review is off. Choose a tool in Settings to use it.');
  const tool = requested ?? aiTool;
  return { tool, executablePath: await locateTool(tool, aiToolPaths[tool]) };
}
