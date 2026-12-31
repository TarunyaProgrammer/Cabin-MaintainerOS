import { z } from 'zod';

// AI review tools: command line programs installed and signed in by the user
export const AiToolIdSchema = z.enum(['antigravity', 'codex', 'claude']);
export type AiToolId = z.infer<typeof AiToolIdSchema>;
