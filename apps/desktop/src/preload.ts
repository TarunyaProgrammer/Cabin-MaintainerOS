import { contextBridge, ipcRenderer } from 'electron';
// Types only: a sandboxed preload cannot load other modules
import type {
  ActionResult,
  AssignClaim,
  AutoAssignment,
  AutoAssignPreview,
  AutomationProposal,
  AutomationRule,
  ContributorPolicy,
  ContributorSnapshot,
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
  RepoRules,
  RepoRulesUpdate,
  Repository,
  ReviewJob,
  ReviewProgressEvent,
  ReviewRequest,
  ReviewResult,
  ReviewSession,
  SavedReply,
  SettingsUpdate,
  WeeklyReport,
  Snooze,
  WorkspaceOverview,
  WorkspacePrefs,
  WriteRequest,
  WritingStyle,
} from '@cabin/shared';
import type { LoadedReview } from '@cabin/review-engine';
import type { ReviewLogEvent } from './review-queue/review-queue-service';

function subscribe<T>(channel: string, callback: (value: T) => void): () => void {
  const listener = (_event: unknown, value: T) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

/** Keeps the last value that arrives before the UI listens, e.g. when a click opened the window. */
function bufferedSubscribe<T>(channel: string): (callback: (value: T) => void) => () => void {
  const callbacks = new Set<(value: T) => void>();
  let waiting: { value: T } | null = null;
  ipcRenderer.on(channel, (_event, value: T) => {
    if (callbacks.size === 0) waiting = { value };
    callbacks.forEach((callback) => callback(value));
  });
  return (callback) => {
    callbacks.add(callback);
    if (waiting) {
      const { value } = waiting;
      waiting = null;
      callback(value);
    }
    return () => {
      callbacks.delete(callback);
    };
  };
}

contextBridge.exposeInMainWorld('electronAPI', {
  // Settings & DB
  getSettings: (): Promise<PublicSettings> => ipcRenderer.invoke('db:get-settings'),
  saveSettings: (update: SettingsUpdate): Promise<void> => ipcRenderer.invoke('db:save-settings', update),

  // Repositories
  getRepositories: (): Promise<Repository[]> => ipcRenderer.invoke('db:get-repositories'),
  saveRepository: (repo: Repository): Promise<void> => ipcRenderer.invoke('db:save-repository', repo),
  deleteRepository: (id: string): Promise<void> => ipcRenderer.invoke('db:delete-repository', id),

  // Review History
  getReviewSessions: (): Promise<ReviewSession[]> => ipcRenderer.invoke('db:get-review-sessions'),

  // GitHub / Octokit Calls
  fetchPendingReviews: (force?: boolean): Promise<any[]> => ipcRenderer.invoke('github:fetch-pending', force),

  // Maintainer inbox
  getInbox: (): Promise<InboxSnapshot> => ipcRenderer.invoke('inbox:get'),
  refreshInbox: (force?: boolean): Promise<InboxSnapshot> => ipcRenderer.invoke('inbox:refresh', force),
  approveWorkflowRuns: (ref: PinnedPullRef): Promise<ActionResult> => ipcRenderer.invoke('inbox:approve-ci', ref),
  mergePullRequest: (ref: PinnedPullRef, method: MergeMethod, allowWithoutChecks: boolean): Promise<ActionResult> =>
    ipcRenderer.invoke('inbox:merge', ref, method, allowWithoutChecks),
  mergeBotPullRequests: (refs: PinnedPullRef[], method: MergeMethod): Promise<ActionResult[]> =>
    ipcRenderer.invoke('inbox:merge-bots', refs, method),
  rerunFailedChecks: (ref: PinnedPullRef): Promise<ActionResult> => ipcRenderer.invoke('inbox:rerun', ref),
  onInboxUpdated: (callback: (snapshot: InboxSnapshot) => void) => {
    const listener = (_event: any, snapshot: InboxSnapshot) => callback(snapshot);
    ipcRenderer.on('inbox:updated', listener);
    return () => {
      ipcRenderer.removeListener('inbox:updated', listener);
    };
  },

  // Pipelines & AI Execution
  loadReview: (owner: string, repo: string, prNumber: number): Promise<LoadedReview> =>
    ipcRenderer.invoke('review:load', owner, repo, prNumber),
  prepareLocalCopy: (owner: string, repo: string, prNumber: number): Promise<{ localPath: string }> =>
    ipcRenderer.invoke('review:prepare-local', owner, repo, prNumber),
  getLocalPath: (owner: string, repo: string): Promise<string | null> =>
    ipcRenderer.invoke('review:local-path', owner, repo),

  // Background AI reviews
  getReviewJobs: (): Promise<ReviewJob[]> => ipcRenderer.invoke('reviews:list'),
  queueReviews: (requests: ReviewRequest[], options?: { tool?: AiToolId; first?: boolean }): Promise<ReviewJob[]> =>
    ipcRenderer.invoke('reviews:queue', requests, options),
  cancelReviewJobs: (ids: string[]): Promise<void> => ipcRenderer.invoke('reviews:cancel', ids),
  retryReviewJob: (id: string): Promise<void> => ipcRenderer.invoke('reviews:retry', id),
  markReviewJobsSeen: (ids: string[]): Promise<void> => ipcRenderer.invoke('reviews:seen', ids),
  onReviewJobsUpdated: (callback: (jobs: ReviewJob[]) => void) => subscribe('reviews:updated', callback),
  onOpenReviews: bufferedSubscribe<null>('reviews:open'),
  detectAiTools: (): Promise<AiToolStatus[]> => ipcRenderer.invoke('ai:detect'),

  submitDecision: (
    owner: string,
    repo: string,
    prNumber: number,
    action: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT',
    commentText: string,
    reviewResult: ReviewResult | null,
    inline?: { comments: InlineComment[]; headSha: string }
  ): Promise<void> =>
    ipcRenderer.invoke('github:submit-review', owner, repo, prNumber, action, commentText, reviewResult, inline),

  // Texts in the user's style. Nothing is posted.
  writeText: (input: WriteRequest): Promise<{ text: string }> => ipcRenderer.invoke('ai:write', input),
  getWritingStyle: (): Promise<WritingStyle> => ipcRenderer.invoke('writing-style:get'),
  saveWritingStyle: (style: WritingStyle): Promise<WritingStyle> => ipcRenderer.invoke('writing-style:save', style),
  learnWritingStyle: (): Promise<WritingStyle> => ipcRenderer.invoke('writing-style:learn'),

  addLabels: (owner: string, repo: string, prNumber: number, labels: string[]): Promise<void> =>
    ipcRenderer.invoke('github:add-labels', owner, repo, prNumber, labels),
  removeLabel: (owner: string, repo: string, prNumber: number, labelName: string): Promise<void> =>
    ipcRenderer.invoke('github:remove-label', owner, repo, prNumber, labelName),
  addAssignees: (owner: string, repo: string, prNumber: number, assignees: string[]): Promise<void> =>
    ipcRenderer.invoke('github:add-assignees', owner, repo, prNumber, assignees),
  removeAssignees: (owner: string, repo: string, prNumber: number, assignees: string[]): Promise<void> =>
    ipcRenderer.invoke('github:remove-assignees', owner, repo, prNumber, assignees),
  fetchPRDetails: (owner: string, repo: string, prNumber: number): Promise<any> =>
    ipcRenderer.invoke('github:fetch-pr-details', owner, repo, prNumber),
  getRepoLabels: (owner: string, repo: string): Promise<string[]> =>
    ipcRenderer.invoke('github:get-repo-labels', owner, repo),
  getRepoAssignees: (owner: string, repo: string): Promise<string[]> =>
    ipcRenderer.invoke('github:get-repo-assignees', owner, repo),

  // Utilities
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('util:open-external', url),
  openLocalFolder: (owner: string, repo: string): Promise<void> => ipcRenderer.invoke('util:open-folder', owner, repo),
  playBeep: (): Promise<void> => ipcRenderer.invoke('util:play-beep'),

  // Progress Logging listeners
  onReviewProgress: (callback: (event: ReviewProgressEvent) => void) => {
    const listener = (_event: any, data: any) => callback(data);
    ipcRenderer.on('review:progress-update', listener);
    return () => ipcRenderer.removeListener('review:progress-update', listener);
  },

  onReviewLog: (callback: (event: ReviewLogEvent) => void) => {
    const listener = (_event: any, data: ReviewLogEvent) => callback(data);
    ipcRenderer.on('review:log-update', listener);
    return () => ipcRenderer.removeListener('review:log-update', listener);
  },

  onPendingReviewsUpdated: (callback: (prs: any[]) => void) => {
    const listener = (_event: any, data: any[]) => callback(data);
    ipcRenderer.on('github:pending-updated', listener);
    return () => ipcRenderer.removeListener('github:pending-updated', listener);
  },

  onSyncError: (callback: (message: string) => void) => {
    const listener = (_event: any, message: string) => callback(message);
    ipcRenderer.on('github:sync-error', listener);
    return () => ipcRenderer.removeListener('github:sync-error', listener);
  },

  askAssistant: (
    owner: string,
    repo: string,
    prNumber: number,
    question: string,
    context: string,
    tool?: AiToolId
  ): Promise<string> => ipcRenderer.invoke('review:chat', owner, repo, prNumber, question, context, tool),

  onAssistantResponse: (callback: (event: AiLogEvent) => void) => {
    const listener = (_event: any, data: AiLogEvent) => callback(data);
    ipcRenderer.on('review:chat-log', listener);
    return () => ipcRenderer.removeListener('review:chat-log', listener);
  },

  resolveReviewLocally: (owner: string, repo: string, prNumber: number, commentText: string): Promise<void> =>
    ipcRenderer.invoke('review:resolve-locally', owner, repo, prNumber, commentText),

  // Contributors
  getContributors: (): Promise<ContributorSnapshot> => ipcRenderer.invoke('contributors:get'),
  refreshContributors: (force?: boolean): Promise<ContributorSnapshot> =>
    ipcRenderer.invoke('contributors:refresh', force),
  getContributorPolicy: (): Promise<ContributorPolicy> => ipcRenderer.invoke('contributors:get-policy'),
  saveContributorPolicy: (policy: ContributorPolicy): Promise<void> =>
    ipcRenderer.invoke('contributors:save-policy', policy),
  assignClaim: (input: AssignClaim): Promise<ActionResult> => ipcRenderer.invoke('contributors:assign', input),
  unassignClaim: (ref: ItemRef, login: string): Promise<ActionResult> =>
    ipcRenderer.invoke('contributors:unassign', ref, login),
  onContributorsUpdated: (callback: (snapshot: ContributorSnapshot) => void) => {
    const listener = (_event: any, snapshot: ContributorSnapshot) => callback(snapshot);
    ipcRenderer.on('contributors:updated', listener);
    return () => ipcRenderer.removeListener('contributors:updated', listener);
  },

  // Automation rules: only approveProposal changes anything on GitHub
  getAutomation: (): Promise<{ rules: AutomationRule[]; replies: SavedReply[]; proposals: AutomationProposal[] }> =>
    ipcRenderer.invoke('automation:get'),
  saveAutomationRules: (rules: AutomationRule[]): Promise<void> => ipcRenderer.invoke('automation:save-rules', rules),
  saveSavedReplies: (replies: SavedReply[]): Promise<void> => ipcRenderer.invoke('automation:save-replies', replies),
  evaluateAutomation: (): Promise<{ proposals: AutomationProposal[]; capped: boolean }> =>
    ipcRenderer.invoke('automation:evaluate'),
  approveProposal: (id: string, editedBody?: string): Promise<AutomationProposal> =>
    ipcRenderer.invoke('automation:approve', id, editedBody),
  dismissProposal: (id: string): Promise<AutomationProposal> => ipcRenderer.invoke('automation:dismiss', id),
  createWeeklyReport: (input: { from: string; to: string; repositories: string[] }): Promise<WeeklyReport> =>
    ipcRenderer.invoke('automation:report', input),
  onAutomationUpdated: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('automation:updated', listener);
    return () => ipcRenderer.removeListener('automation:updated', listener);
  },
  // What Cabin may do in which repository
  getRepoRules: (): Promise<RepoRules> => ipcRenderer.invoke('repo-rules:get'),
  saveRepoRules: (update: RepoRulesUpdate): Promise<RepoRules> => ipcRenderer.invoke('repo-rules:save', update),
  onRepoRulesUpdated: (callback: (rules: RepoRules) => void) => subscribe('repo-rules:updated', callback),
  // What happened in the repositories since Cabin was last used
  getActivity: (): Promise<ActivityStatus> => ipcRenderer.invoke('activity:get'),
  refreshActivity: (): Promise<ActivityStatus> => ipcRenderer.invoke('activity:refresh'),
  onActivityUpdated: (callback: (status: ActivityStatus) => void) => subscribe('activity:updated', callback),
  getAutoAssignments: (): Promise<AutoAssignment[]> => ipcRenderer.invoke('auto-assign:list'),
  undoAutoAssignment: (id: string): Promise<ActionResult> => ipcRenderer.invoke('auto-assign:undo', id),
  previewAutoAssign: (repos: string[]): Promise<AutoAssignPreview> => ipcRenderer.invoke('auto-assign:preview', repos),
  onAutoAssignmentsUpdated: (callback: (entries: AutoAssignment[]) => void) =>
    subscribe('auto-assign:updated', callback),

  // Workspace overview and local preferences
  getWorkspace: (): Promise<WorkspaceOverview> => ipcRenderer.invoke('workspace:get'),
  refreshWorkspace: (force?: boolean): Promise<WorkspaceOverview> => ipcRenderer.invoke('workspace:refresh', force),
  onWorkspaceUpdated: (callback: (overview: WorkspaceOverview) => void) => subscribe('workspace:updated', callback),
  getPrefs: (): Promise<WorkspacePrefs> => ipcRenderer.invoke('prefs:get'),
  savePrefs: (update: Partial<WorkspacePrefs>): Promise<WorkspacePrefs> => ipcRenderer.invoke('prefs:save', update),
  getSnoozes: (): Promise<Snooze[]> => ipcRenderer.invoke('snooze:list'),
  snoozeItem: (ref: ItemRef, until: string): Promise<Snooze[]> => ipcRenderer.invoke('snooze:add', ref, until),
  unsnoozeItem: (ref: ItemRef): Promise<Snooze[]> => ipcRenderer.invoke('snooze:remove', ref),
  getNotes: (): Promise<Note[]> => ipcRenderer.invoke('notes:list'),
  saveNote: (note: Pick<Note, 'key' | 'body'>): Promise<Note[]> => ipcRenderer.invoke('notes:save', note),

  // Issues
  getIssues: (): Promise<IssueSnapshot> => ipcRenderer.invoke('issues:get'),
  refreshIssues: (force?: boolean): Promise<IssueSnapshot> => ipcRenderer.invoke('issues:refresh', force),
  onIssuesUpdated: (callback: (snapshot: IssueSnapshot) => void) => subscribe('issues:updated', callback),
  getIssueDetail: (ref: ItemRef): Promise<IssueDetail> => ipcRenderer.invoke('issues:detail', ref),
  getIssueOptions: (owner: string, repo: string): Promise<IssueOptions> =>
    ipcRenderer.invoke('issues:options', owner, repo),
  changeIssues: (refs: ItemRef[], change: IssueChange): Promise<ActionResult[]> =>
    ipcRenderer.invoke('issues:change', refs, change),
  createIssue: (input: NewIssue): Promise<{ ok: boolean; message: string; ref: ItemRef | null; url: string | null }> =>
    ipcRenderer.invoke('issues:create', input),
  draftIssue: (input: {
    owner: string;
    repo: string;
    note: string;
    tool?: AiToolId;
  }): Promise<{ draft: IssueDraft; similar: { number: number; title: string }[] }> =>
    ipcRenderer.invoke('issues:draft', input),

  // Notifications and menu commands
  getNotifications: (): Promise<AppNotification[]> => ipcRenderer.invoke('notifications:list'),
  markNotificationsRead: (ids: string[] | 'all'): Promise<AppNotification[]> =>
    ipcRenderer.invoke('notifications:read', ids),
  onNotificationsUpdated: (callback: (notifications: AppNotification[]) => void) =>
    subscribe('notifications:updated', callback),
  onCommand: bufferedSubscribe<string>('app:command'),
  onNavigate: bufferedSubscribe<ItemRef>('app:navigate'),
});
