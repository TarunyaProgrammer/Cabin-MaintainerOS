import { PublicSettings, SettingsUpdate, Repository, ReviewSession, ReviewResult } from '@cabin/shared';

export interface ElectronAPI {
  getSettings: () => Promise<PublicSettings>;
  saveSettings: (update: SettingsUpdate) => Promise<void>;
  getRepositories: () => Promise<Repository[]>;
  saveRepository: (repo: Repository) => Promise<void>;
  deleteRepository: (id: string) => Promise<void>;
  getReviewSessions: () => Promise<ReviewSession[]>;
  fetchPendingReviews: (force?: boolean) => Promise<any[]>;
  prepareReview: (
    owner: string,
    repo: string,
    prNumber: number,
    targetBranch: string
  ) => Promise<any>;
  runAIReview: (
    owner: string,
    repo: string,
    prNumber: number,
    targetBranch: string
  ) => Promise<ReviewResult>;
  submitDecision: (
    owner: string,
    repo: string,
    prNumber: number,
    action: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT',
    comment: string,
    reviewResult: ReviewResult | null
  ) => Promise<void>;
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
  onReviewProgress: (callback: (data: { stepName: string; progress: number; status: string }) => void) => () => void;
  onReviewLog: (callback: (data: string) => void) => () => void;
  onPendingReviewsUpdated: (callback: (prs: any[]) => void) => () => void;
  onSyncError: (callback: (message: string) => void) => () => void;
  askAntigravity: (owner: string, repo: string, prNumber: number, question: string, context: string) => Promise<string>;
  onAntigravityChatResponse: (callback: (data: string) => void) => () => void;
  resolveReviewLocally: (owner: string, repo: string, prNumber: number, commentText: string) => Promise<void>;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
