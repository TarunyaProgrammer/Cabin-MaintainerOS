import { create } from 'zustand';
import { PublicSettings, SettingsUpdate, Repository, PullRequest, ReviewSession, ReviewResult, DiscussionSummary, RepositoryContext, WorkerLog } from '@cabin/shared';
import { errorMessage, isNotFoundError } from './lib/errors';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}

interface ActiveReviewState {
  loadStatus: 'loading' | 'ready' | 'not_found' | 'error';
  loadError: string | null;
  pullRequest: PullRequest | null;
  discussionSummary: DiscussionSummary | null;
  repositoryContext: RepositoryContext | null;
  workerLogs: WorkerLog[];
  localPath: string;
  aiReviewResult: ReviewResult | null;
  pipelineRunning: boolean;
  pipelineProgress: { stepName: string; progress: number; status: string } | null;
  aiRunning: boolean;
  aiError: string | null;
  aiLogs: string;
  chatMessages: ChatMessage[];
  chatLoading: boolean;
  chatStreamingResponse: string;
}

interface CabinStore {
  settings: PublicSettings;
  repositories: Repository[];
  reviews: PullRequest[];
  history: ReviewSession[];
  loadingReviews: boolean;
  loadingHistory: boolean;
  error: string | null;
  errorSource: string | null;

  // Actions
  dismissError: () => void;
  loadSettings: () => Promise<void>;
  /** Rejects when the settings could not be saved. */
  saveSettings: (update: SettingsUpdate) => Promise<void>;
  loadRepositories: () => Promise<void>;
  deleteRepository: (id: string) => Promise<void>;
  openLocalFolder: (owner: string, repo: string) => Promise<void>;
  loadHistory: () => Promise<void>;
  fetchReviews: (force?: boolean) => Promise<void>;

  // Active Review State
  activeReview: ActiveReviewState;
  fetchAndSetActivePR: (owner: string, repo: string, prNumber: number) => Promise<void>;
  prepareActiveReview: () => Promise<void>;
  runAIReview: () => Promise<void>;
  resetActiveReview: () => void;
  sendChatMessage: (question: string, context: string) => Promise<void>;

  // These reject when GitHub or the database refuses the change, so callers must handle the error.
  submitReviewDecision: (action: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT', comment: string) => Promise<void>;
  resolveReviewLocally: (owner: string, repo: string, prNumber: number, comment: string) => Promise<void>;
  addLabels: (labels: string[]) => Promise<void>;
  removeLabel: (labelName: string) => Promise<void>;
  addAssignees: (assignees: string[]) => Promise<void>;
  removeAssignees: (assignees: string[]) => Promise<void>;
}

const emptyActiveReview = (): ActiveReviewState => ({
  loadStatus: 'loading',
  loadError: null,
  pullRequest: null,
  discussionSummary: null,
  repositoryContext: null,
  workerLogs: [],
  localPath: '',
  aiReviewResult: null,
  pipelineRunning: false,
  pipelineProgress: null,
  aiRunning: false,
  aiError: null,
  aiLogs: '',
  chatMessages: [],
  chatLoading: false,
  chatStreamingResponse: '',
});

export const useCabinStore = create<CabinStore>((set, get) => {
  // Bumped whenever another PR is opened, so late responses for the previous one are dropped.
  let reviewGeneration = 0;

  const patchActive = (
    generation: number,
    patch: (active: ActiveReviewState) => Partial<ActiveReviewState>
  ) => {
    if (generation !== reviewGeneration) return;
    set((state) => ({ activeReview: { ...state.activeReview, ...patch(state.activeReview) } }));
  };

  const patchPullRequest = (id: string, patch: (pr: PullRequest) => Partial<PullRequest>) =>
    set((state) => {
      const pr = state.activeReview.pullRequest;
      if (!pr || pr.id !== id) return {};
      return { activeReview: { ...state.activeReview, pullRequest: { ...pr, ...patch(pr) } } };
    });

  const fail = (source: string, err: unknown) => set({ error: errorMessage(err), errorSource: source });

  // Only the action that raised an error clears it; an unrelated success must not hide it.
  const succeed = (source: string) => {
    if (get().errorSource === source) set({ error: null, errorSource: null });
  };

  const beep = () => {
    window.electronAPI.playBeep().catch(() => {});
  };

  return {
    settings: {
      hasGithubToken: false,
      secureStorageAvailable: true,
      workspacePath: '',
      antigravityPath: '',
      theme: 'dark',
    },
    repositories: [],
    reviews: [],
    history: [],
    loadingReviews: false,
    loadingHistory: false,
    error: null,
    errorSource: null,

    activeReview: emptyActiveReview(),

    dismissError: () => set({ error: null, errorSource: null }),

    loadSettings: async () => {
      try {
        const settings = await window.electronAPI.getSettings();
        set({ settings });
        succeed('settings');
      } catch (err) {
        fail('settings', err);
      }
    },

    saveSettings: async (update) => {
      await window.electronAPI.saveSettings(update);
      await get().loadSettings();
    },

    loadRepositories: async () => {
      try {
        const repositories = await window.electronAPI.getRepositories();
        set({ repositories });
        succeed('repositories');
      } catch (err) {
        fail('repositories', err);
      }
    },

    deleteRepository: async (id) => {
      try {
        await window.electronAPI.deleteRepository(id);
        succeed('delete-repository');
        await get().loadRepositories();
      } catch (err) {
        fail('delete-repository', err);
      }
    },

    openLocalFolder: async (owner, repo) => {
      try {
        await window.electronAPI.openLocalFolder(owner, repo);
        succeed('open-folder');
      } catch (err) {
        fail('open-folder', err);
      }
    },

    loadHistory: async () => {
      set({ loadingHistory: true });
      try {
        const history = await window.electronAPI.getReviewSessions();
        set({ history, loadingHistory: false });
        succeed('history');
      } catch (err) {
        set({ loadingHistory: false });
        fail('history', err);
      }
    },

    fetchReviews: async (force) => {
      set({ loadingReviews: true });
      try {
        const reviews = await window.electronAPI.fetchPendingReviews(force);
        set({ reviews, loadingReviews: false });
        succeed('reviews');
      } catch (err) {
        set({ loadingReviews: false });
        fail('reviews', err);
      }
    },

    fetchAndSetActivePR: async (owner, repo, prNumber) => {
      const generation = ++reviewGeneration;
      set({ activeReview: emptyActiveReview() });
      try {
        const pullRequest = await window.electronAPI.fetchPRDetails(owner, repo, prNumber);
        patchActive(generation, () =>
          pullRequest ? { pullRequest, loadStatus: 'ready' } : { loadStatus: 'not_found' }
        );
      } catch (err) {
        const message = errorMessage(err);
        patchActive(generation, () => ({
          loadStatus: isNotFoundError(message) ? 'not_found' : 'error',
          loadError: message,
        }));
      }
    },

    prepareActiveReview: async () => {
      const { pullRequest } = get().activeReview;
      if (!pullRequest) return;
      const generation = reviewGeneration;

      patchActive(generation, () => ({
        pipelineRunning: true,
        pipelineProgress: { stepName: 'Initializing...', progress: 0, status: 'running' },
      }));

      const unsubscribe = window.electronAPI.onReviewProgress((pipelineProgress) => {
        patchActive(generation, () => ({ pipelineProgress }));
      });

      try {
        const result = await window.electronAPI.prepareReview(
          pullRequest.repoOwner,
          pullRequest.repoName,
          pullRequest.prNumber,
          pullRequest.targetBranch
        );

        patchActive(generation, () => ({
          pullRequest: result.pullRequest,
          discussionSummary: result.discussionSummary,
          repositoryContext: result.repositoryContext,
          workerLogs: result.workerLogs,
          localPath: result.localPath,
          pipelineRunning: false,
        }));

        // Update reviews list with the prepared PR status
        set((state) => ({
          reviews: state.reviews.map((r) =>
            r.id === pullRequest.id ? { ...r, ciStatus: result.pullRequest.ciStatus, mergeConflictStatus: result.pullRequest.mergeConflictStatus } : r
          ),
        }));

        await get().loadRepositories();
        beep();
      } catch (err) {
        patchActive(generation, () => ({
          pipelineRunning: false,
          pipelineProgress: { stepName: errorMessage(err), progress: 100, status: 'failed' },
        }));
      } finally {
        unsubscribe();
      }
    },

    runAIReview: async () => {
      const { pullRequest, localPath } = get().activeReview;
      if (!pullRequest || !localPath) return;
      const generation = reviewGeneration;

      patchActive(generation, () => ({
        aiRunning: true,
        aiError: null,
        aiLogs: '[Cabin] Initializing Antigravity Review Runner...\n',
      }));

      const unsubscribe = window.electronAPI.onReviewLog((chunk) => {
        patchActive(generation, (active) => ({ aiLogs: active.aiLogs + chunk }));
      });

      try {
        const aiReviewResult = await window.electronAPI.runAIReview(
          pullRequest.repoOwner,
          pullRequest.repoName,
          pullRequest.prNumber,
          pullRequest.targetBranch
        );
        patchActive(generation, () => ({ aiReviewResult, aiRunning: false }));
        beep();
      } catch (err) {
        patchActive(generation, () => ({ aiError: errorMessage(err), aiRunning: false }));
      } finally {
        unsubscribe();
      }
    },

    submitReviewDecision: async (action, comment) => {
      const { pullRequest, aiReviewResult } = get().activeReview;
      if (!pullRequest) throw new Error('The pull request is not loaded.');

      await window.electronAPI.submitDecision(
        pullRequest.repoOwner,
        pullRequest.repoName,
        pullRequest.prNumber,
        action,
        comment,
        aiReviewResult
      );

      patchPullRequest(pullRequest.id, () => ({
        reviewStatus: action.toLowerCase() as PullRequest['reviewStatus'],
      }));
      await get().loadHistory();
      await get().fetchReviews();
      beep();
    },

    resolveReviewLocally: async (owner, repo, prNumber, comment) => {
      await window.electronAPI.resolveReviewLocally(owner, repo, prNumber, comment);

      const active = get().activeReview.pullRequest;
      if (active && active.repoOwner === owner && active.repoName === repo && active.prNumber === prNumber) {
        patchPullRequest(active.id, () => ({ reviewStatus: 'resolved_locally' }));
      }
      await get().loadHistory();
      await get().fetchReviews();
      beep();
    },

    addLabels: async (labels) => {
      const { pullRequest } = get().activeReview;
      if (!pullRequest) return;
      await window.electronAPI.addLabels(pullRequest.repoOwner, pullRequest.repoName, pullRequest.prNumber, labels);
      patchPullRequest(pullRequest.id, (pr) => ({ labels: [...new Set([...pr.labels, ...labels])] }));
    },

    removeLabel: async (labelName) => {
      const { pullRequest } = get().activeReview;
      if (!pullRequest) return;
      await window.electronAPI.removeLabel(pullRequest.repoOwner, pullRequest.repoName, pullRequest.prNumber, labelName);
      patchPullRequest(pullRequest.id, (pr) => ({ labels: pr.labels.filter((l) => l !== labelName) }));
    },

    addAssignees: async (assignees) => {
      const { pullRequest } = get().activeReview;
      if (!pullRequest) return;
      await window.electronAPI.addAssignees(pullRequest.repoOwner, pullRequest.repoName, pullRequest.prNumber, assignees);
      patchPullRequest(pullRequest.id, (pr) => ({ assignees: [...new Set([...(pr.assignees ?? []), ...assignees])] }));
    },

    removeAssignees: async (assignees) => {
      const { pullRequest } = get().activeReview;
      if (!pullRequest) return;
      await window.electronAPI.removeAssignees(pullRequest.repoOwner, pullRequest.repoName, pullRequest.prNumber, assignees);
      patchPullRequest(pullRequest.id, (pr) => ({ assignees: (pr.assignees ?? []).filter((a) => !assignees.includes(a)) }));
    },

    resetActiveReview: () => {
      reviewGeneration++;
      set({ activeReview: emptyActiveReview() });
    },

    sendChatMessage: async (question, context) => {
      const { pullRequest, localPath } = get().activeReview;
      if (!pullRequest || !localPath) return;
      const generation = reviewGeneration;

      const addMessage = (role: ChatMessage['role'], content: string) =>
        patchActive(generation, (active) => ({
          chatMessages: [...active.chatMessages, { role, content, timestamp: Date.now() }],
          chatLoading: role === 'user',
          chatStreamingResponse: '',
        }));

      addMessage('user', question);

      const unsubscribe = window.electronAPI.onAntigravityChatResponse((chunk) => {
        patchActive(generation, (active) => ({ chatStreamingResponse: active.chatStreamingResponse + chunk }));
      });

      try {
        const fullResponse = await window.electronAPI.askAntigravity(
          pullRequest.repoOwner,
          pullRequest.repoName,
          pullRequest.prNumber,
          question,
          context
        );
        addMessage('assistant', fullResponse || get().activeReview.chatStreamingResponse);
      } catch (err) {
        addMessage('assistant', `Error communicating with Antigravity: ${errorMessage(err)}`);
      } finally {
        unsubscribe();
      }
    },
  };
});
