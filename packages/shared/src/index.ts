import { z } from 'zod';
import { AiToolId, AiToolIdSchema } from './ai-tools';

export * from './maintainer';
export * from './workspace';
export * from './issues';
export * from './review-jobs';
export * from './ai-tools';
export * from './writing';
export * from './repo-rules';

// Check & Review Status Enums
export type CheckStatus = 'passed' | 'failed' | 'pending' | 'unknown';
export type ReviewStatus = 'pending' | 'reviewing' | 'ready' | 'error';
export type ApprovalDecision = 'approve' | 'request_changes' | 'comment' | 'resolved_locally' | 'pending';

export const AI_TOOL_LABELS: Record<AiToolId, string> = {
  antigravity: 'Antigravity',
  codex: 'Codex',
  claude: 'Claude',
};

export interface AiToolStatus {
  id: AiToolId;
  label: string;
  path: string | null;
  version: string | null;
  available: boolean;
  problem: string | null;
}

/** Identifies one AI run in log events, since several can be active at once. */
export interface AiRunRef {
  owner: string;
  repo: string;
  prNumber: number;
  tool: AiToolId;
}
export interface AiLogEvent extends AiRunRef {
  chunk: string;
}

export interface ReviewProgressEvent {
  owner: string;
  repo: string;
  prNumber: number;
  stepName: string;
  progress: number;
  status: string;
}

export const AiToolPathsSchema = z.partialRecord(
  AiToolIdSchema,
  z
    .string()
    .trim()
    .max(1000)
    .regex(/^(\/|[A-Za-z]:[\\/])/, 'The path of an AI tool must be absolute, for example /usr/local/bin/tool')
);
export type AiToolPaths = z.infer<typeof AiToolPathsSchema>;

// Settings Schema
export const SettingsSchema = z.object({
  githubToken: z.string().default(''),
  workspacePath: z.string().default(''),
  /** Tool used unless another is picked. Null turns AI off. */
  aiTool: AiToolIdSchema.nullable().default(null),
  /** Executables to use instead of the detected ones. */
  aiToolPaths: AiToolPathsSchema.default({}),
  theme: z.enum(['light', 'dark']).default('dark'),
});
/** Main-process only: contains the decrypted token. Never send this over IPC. */
export type Settings = z.infer<typeof SettingsSchema>;

/** What the renderer may see. The token itself is write-only from the UI. */
export interface PublicSettings {
  hasGithubToken: boolean;
  /** False when the OS keychain is unavailable; saving a token is refused in that case. */
  secureStorageAvailable: boolean;
  workspacePath: string;
  aiTool: AiToolId | null;
  aiToolPaths: AiToolPaths;
  theme: 'light' | 'dark';
}

/** Omitted fields are left unchanged. An empty githubToken removes the saved token. */
export const SettingsUpdateSchema = z
  .object({
    githubToken: z.string().trim().max(500),
    workspacePath: z.string().trim().min(1).max(1000),
    aiTool: AiToolIdSchema.nullable(),
    /** Replaces all saved paths. */
    aiToolPaths: AiToolPathsSchema,
    theme: z.enum(['light', 'dark']),
  })
  .partial()
  .strict();
export type SettingsUpdate = z.infer<typeof SettingsUpdateSchema>;

// Repository Schema
export const RepositorySchema = z.object({
  id: z.string(),
  name: z.string(),
  owner: z.string(),
  localPath: z.string(),
  lastSyncedAt: z.string().optional(),
});
export type Repository = z.infer<typeof RepositorySchema>;

// Finding (AI / Lint violation)
export const FindingSchema = z.object({
  file: z.string(),
  line: z.number().optional(),
  codeSnippet: z.string().optional(),
  description: z.string(),
  severity: z.enum(['high', 'medium', 'low']),
  suggestion: z.string().optional(),
  /** The exact code the finding is about. Findings whose quote is not in the file are dropped. */
  quote: z.string().optional(),
  /** The concrete case that goes wrong. */
  consequence: z.string().optional(),
  /** False when it depends on code the tool has not seen, so the user should check it first. */
  sure: z.boolean().optional(),
  /** The same point as a comment to the author, in the user's writing style. */
  comment: z.string().optional(),
  /** True when GitHub accepts a comment on this line, because it is part of the diff. */
  inDiff: z.boolean().optional(),
});
export type Finding = z.infer<typeof FindingSchema>;

// Review Result Model
export const ReviewResultSchema = z.object({
  summary: z.string(),
  /** Only in reviews made before findings were checked against the code. */
  overallRisk: z.enum(['high', 'medium', 'low']).optional(),
  confidence: z.number().optional(), // Percentage (0-100)
  highSeverityFindings: z.array(FindingSchema).default([]),
  mediumSeverityFindings: z.array(FindingSchema).default([]),
  lowSeverityFindings: z.array(FindingSchema).default([]),
  filesMentioned: z.array(z.string()).default([]),
  suggestions: z.array(z.string()).default([]),
  estimatedApprovalRecommendation: z.enum(['approve', 'request_changes', 'comment', 'needs_manual_review']),
  /** Which tool wrote the review. Missing in reviews saved by older versions. */
  tool: AiToolIdSchema.optional(),
  /** What the linked issue asks for and the change does not do yet. */
  missing: z.array(z.string()).default([]),
  /** Comments to the author for each possible decision, in the user's writing style. */
  comments: z.object({ approve: z.string(), request_changes: z.string(), comment: z.string() }).optional(),
});
export type ReviewResult = z.infer<typeof ReviewResultSchema>;

export const ReviewItemSchema = z.object({
  reviewer: z.string(),
  state: z.string(),
  submittedAt: z.string().optional(),
  body: z.string().optional(),
});
export type ReviewItem = z.infer<typeof ReviewItemSchema>;

// Discussion Summary Schema
export const DiscussionSummarySchema = z.object({
  summary: z.string(),
  requestedChanges: z.array(z.string()).default([]),
  questions: z.array(z.string()).default([]),
  pendingReplies: z.array(z.string()).default([]),
  resolvedDiscussions: z.number().default(0),
  openConversations: z.number().default(0),
  reviewsList: z.array(ReviewItemSchema).default([]),
});
export type DiscussionSummary = z.infer<typeof DiscussionSummarySchema>;

// Repository Context Schema
export const RepositoryContextSchema = z.object({
  readme: z.string().optional(),
  contributing: z.string().optional(),
  prTemplate: z.string().optional(),
  issueTemplate: z.string().optional(),
  repoRules: z.array(z.string()).default([]),
});
export type RepositoryContext = z.infer<typeof RepositoryContextSchema>;

// Pull Request Model
export const PullRequestSchema = z.object({
  id: z.string(),
  prNumber: z.number(),
  repositoryId: z.string(),
  repoName: z.string(),
  repoOwner: z.string(),
  title: z.string(),
  author: z.string(),
  authorAvatarUrl: z.string().optional(),
  requestedDate: z.string(),
  labels: z.array(z.string()).default([]),
  ciStatus: z.enum(['passed', 'failed', 'pending', 'unknown']).default('unknown'),
  mergeConflictStatus: z.enum(['passed', 'failed', 'pending', 'unknown']).default('unknown'), // passed = no conflicts
  dcoStatus: z.enum(['passed', 'failed', 'pending', 'unknown']).default('unknown'),
  lastUpdated: z.string(),
  aiStatus: z.enum(['pending', 'reviewing', 'ready', 'error']).default('pending'),
  reviewStatus: z.enum(['approve', 'request_changes', 'comment', 'resolved_locally', 'pending']).default('pending'),
  branchName: z.string(),
  targetBranch: z.string().default('main'),
  description: z.string().optional(),
  assignees: z.array(z.string()).default([]),
});
export type PullRequest = z.infer<typeof PullRequestSchema>;

// Worker Execution Logs
export interface WorkerLog {
  workerName: string;
  status: 'success' | 'failed';
  durationMs: number;
  error?: string;
  output?: any;
}

// Review Session Model (Saved in History)
export interface ReviewSession {
  id: string;
  prNumber: number;
  repositoryId: string;
  repoName: string;
  repoOwner: string;
  decision: ApprovalDecision;
  reviewedAt: string;
  aiSummary: string;
  /** Null when no AI review was run for this decision. */
  reviewResult: ReviewResult | null;
  discussionSummary: DiscussionSummary;
  workerLogs: WorkerLog[];
}
