import {
  ActionResult,
  AssignClaim,
  AutoAssignment,
  AutoAssignPreview,
  AutomationProposal,
  AutomationRule,
  ContributorPolicy,
  ContributorSnapshot,
  DiscussionSummary,
  AiLogEvent,
  AiToolId,
  AiToolStatus,
  ActivityStatus,
  AppNotification,
  InboxSnapshot,
  InlineComment,
  IssueChange,
  IssueDetail,
  IssueDraft,
  IssueOptions,
  IssueSnapshot,
  ItemRef,
  MergeMethod,
  NewIssue,
  Note,
  PinnedPullRef,
  PublicSettings,
  PullRequest,
  RepoRules,
  RepoRulesUpdate,
  Repository,
  RepositoryContext,
  ReviewJob,
  ReviewProgressEvent,
  ReviewRequest,
  ReviewResult,
  ReviewSession,
  SavedReply,
  SettingsUpdate,
  WeeklyReport,
  WorkerLog,
  Snooze,
  WorkspaceOverview,
  WorkspacePrefs,
  WriteRequest,
  WritingStyle,
} from '@cabin/shared';

export interface ElectronAPI {
  getSettings: () => Promise<PublicSettings>;
  saveSettings: (update: SettingsUpdate) => Promise<void>;
  getRepositories: () => Promise<Repository[]>;
  saveRepository: (repo: Repository) => Promise<void>;
  deleteRepository: (id: string) => Promise<void>;
  getReviewSessions: () => Promise<ReviewSession[]>;
  fetchPendingReviews: (force?: boolean) => Promise<any[]>;
  getReviewJobs(): Promise<ReviewJob[]>;
  queueReviews(requests: ReviewRequest[], options?: { tool?: AiToolId; first?: boolean }): Promise<ReviewJob[]>;
  cancelReviewJobs(ids: string[]): Promise<void>;
  retryReviewJob(id: string): Promise<void>;
  markReviewJobsSeen(ids: string[]): Promise<void>;
  onReviewJobsUpdated(cb: (jobs: ReviewJob[]) => void): () => void;
  onOpenReviews(cb: () => void): () => void;
  loadReview(
    owner: string,
    repo: string,
    prNumber: number
  ): Promise<{
    pullRequest: PullRequest;
    headSha: string;
    discussionSummary: DiscussionSummary;
    repositoryContext: RepositoryContext;
    workerLogs: WorkerLog[];
    prCommitCount?: number;
    unsignedCommitCount?: number;
  }>;
  /** Slow. Reports through onReviewProgress. */
  prepareLocalCopy(owner: string, repo: string, prNumber: number): Promise<{ localPath: string }>;
  getLocalPath(owner: string, repo: string): Promise<string | null>;
  detectAiTools: () => Promise<AiToolStatus[]>;
  submitDecision: (
    owner: string,
    repo: string,
    prNumber: number,
    action: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT',
    comment: string,
    reviewResult: ReviewResult | null,
    /** Comments on lines of headSha. Those outside the diff are moved into the text. */
    inline?: { comments: InlineComment[]; headSha: string }
  ) => Promise<void>;
  /** Slow. Returns text for the user to edit and posts nothing. */
  writeText(input: WriteRequest): Promise<{ text: string }>;
  getWritingStyle(): Promise<WritingStyle>;
  saveWritingStyle(style: WritingStyle): Promise<WritingStyle>;
  /** A proposal from the user's own comments on GitHub. It is not saved. */
  learnWritingStyle(): Promise<WritingStyle>;
  addLabels: (owner: string, repo: string, prNumber: number, labels: string[]) => Promise<void>;
  removeLabel: (owner: string, repo: string, prNumber: number, labelName: string) => Promise<void>;
  addAssignees: (owner: string, repo: string, prNumber: number, assignees: string[]) => Promise<void>;
  removeAssignees: (owner: string, repo: string, prNumber: number, assignees: string[]) => Promise<void>;
  fetchPRDetails: (owner: string, repo: string, prNumber: number) => Promise<any>;
  getRepoLabels: (owner: string, repo: string) => Promise<string[]>;
  getRepoAssignees: (owner: string, repo: string) => Promise<string[]>;
  openExternal: (url: string) => Promise<void>;
  openLocalFolder: (owner: string, repo: string) => Promise<void>;
  playBeep: () => Promise<void>;
  onReviewProgress: (callback: (event: ReviewProgressEvent) => void) => () => void;
  onReviewLog: (callback: (event: AiLogEvent & { jobId: string }) => void) => () => void;
  onPendingReviewsUpdated: (callback: (prs: any[]) => void) => () => void;
  onSyncError: (callback: (message: string) => void) => () => void;
  askAssistant: (owner: string, repo: string, prNumber: number, question: string, context: string, tool?: AiToolId) => Promise<string>;
  onAssistantResponse: (callback: (event: AiLogEvent) => void) => () => void;
  resolveReviewLocally: (owner: string, repo: string, prNumber: number, commentText: string) => Promise<void>;
  /** Cached, no network. */
  getInbox(): Promise<InboxSnapshot>;
  refreshInbox(force?: boolean): Promise<InboxSnapshot>;
  // These resolve with ok === false when the action is refused, and reject on unexpected failures.
  approveWorkflowRuns(ref: PinnedPullRef): Promise<ActionResult>;
  mergePullRequest(ref: PinnedPullRef, method: MergeMethod, allowWithoutChecks: boolean): Promise<ActionResult>;
  mergeBotPullRequests(refs: PinnedPullRef[], method: MergeMethod): Promise<ActionResult[]>;
  rerunFailedChecks(ref: PinnedPullRef): Promise<ActionResult>;
  onInboxUpdated(cb: (s: InboxSnapshot) => void): () => void;
  getContributors: () => Promise<ContributorSnapshot>;
  refreshContributors: (force?: boolean) => Promise<ContributorSnapshot>;
  getContributorPolicy: () => Promise<ContributorPolicy>;
  saveContributorPolicy: (policy: ContributorPolicy) => Promise<void>;
  assignClaim: (input: AssignClaim) => Promise<ActionResult>;
  unassignClaim: (ref: ItemRef, login: string) => Promise<ActionResult>;
  onContributorsUpdated: (callback: (snapshot: ContributorSnapshot) => void) => () => void;
  getAutomation: () => Promise<{ rules: AutomationRule[]; replies: SavedReply[]; proposals: AutomationProposal[] }>;
  saveAutomationRules: (rules: AutomationRule[]) => Promise<void>;
  saveSavedReplies: (replies: SavedReply[]) => Promise<void>;
  evaluateAutomation: () => Promise<{ proposals: AutomationProposal[]; capped: boolean }>;
  approveProposal: (id: string, editedBody?: string) => Promise<AutomationProposal>;
  dismissProposal: (id: string) => Promise<AutomationProposal>;
  createWeeklyReport: (input: { from: string; to: string; repositories: string[] }) => Promise<WeeklyReport>;
  onAutomationUpdated: (callback: () => void) => () => void;
  getRepoRules(): Promise<RepoRules>;
  /** Omitted fields stay as they are. */
  saveRepoRules(update: RepoRulesUpdate): Promise<RepoRules>;
  onRepoRulesUpdated(cb: (rules: RepoRules) => void): () => void;
  getAutoAssignments(): Promise<AutoAssignment[]>;
  undoAutoAssignment(id: string): Promise<ActionResult>;
  /** Reads only. */
  previewAutoAssign(repos: string[]): Promise<AutoAssignPreview>;
  onAutoAssignmentsUpdated(cb: (entries: AutoAssignment[]) => void): () => void;
  /** Cached, no network. */
  getActivity(): Promise<ActivityStatus>;
  refreshActivity(): Promise<ActivityStatus>;
  onActivityUpdated(cb: (status: ActivityStatus) => void): () => void;
  getWorkspace(): Promise<WorkspaceOverview>;
  refreshWorkspace(force?: boolean): Promise<WorkspaceOverview>;
  onWorkspaceUpdated(cb: (w: WorkspaceOverview) => void): () => void;
  getPrefs(): Promise<WorkspacePrefs>;
  savePrefs(update: Partial<WorkspacePrefs>): Promise<WorkspacePrefs>;
  getSnoozes(): Promise<Snooze[]>;
  snoozeItem(ref: ItemRef, until: string): Promise<Snooze[]>;
  unsnoozeItem(ref: ItemRef): Promise<Snooze[]>;
  getNotes(): Promise<Note[]>;
  saveNote(note: { key: string; body: string }): Promise<Note[]>;
  getNotifications(): Promise<AppNotification[]>;
  markNotificationsRead(ids: string[] | 'all'): Promise<AppNotification[]>;
  onNotificationsUpdated(cb: (n: AppNotification[]) => void): () => void;
  /** Cached, no network. */
  getIssues(): Promise<IssueSnapshot>;
  refreshIssues(force?: boolean): Promise<IssueSnapshot>;
  onIssuesUpdated(cb: (s: IssueSnapshot) => void): () => void;
  getIssueDetail(ref: ItemRef): Promise<IssueDetail>;
  getIssueOptions(owner: string, repo: string): Promise<IssueOptions>;
  changeIssues(refs: ItemRef[], change: IssueChange): Promise<ActionResult[]>;
  createIssue(input: NewIssue): Promise<{ ok: boolean; message: string; ref: ItemRef | null; url: string | null }>;
  draftIssue(input: { owner: string; repo: string; note: string; tool?: AiToolId }): Promise<{
    draft: IssueDraft;
    similar: { number: number; title: string }[];
  }>;
  /** 'palette', 'refresh', 'settings' or 'go:1' to 'go:9' from the app menu. */
  onCommand(cb: (command: string) => void): () => void;
  onNavigate(cb: (ref: ItemRef) => void): () => void;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
