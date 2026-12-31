import { create } from 'zustand';
import { AiToolId, PublicSettings, SettingsUpdate, Repository, PullRequest, ReviewSession, ReviewResult, DiscussionSummary, RepositoryContext, WorkerLog } from '@cabin/shared';
import { isSameRun, pullKey, pullRef, TOOL_LABELS } from './lib/ai';
import { errorMessage, isNotFoundError } from './lib/errors';

export interface ChatMessage {
  role: 'user' | 'assistant';
  /** The tool that answered. */
  tool?: AiToolId;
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
  pipelineRunning: boolean;
  pipelineProgress: { stepName: string; progress: number; status: string } | null;
  chatMessages: ChatMessage[];
  chatLoading: boolean;
  chatStreamingResponse: string;
  chatTool: AiToolId | null;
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
  resetActiveReview: () => void;
  /** Uses the default tool unless another is given. */
  sendChatMessage: (question: string, context: string, tool?: AiToolId) => Promise<void>;

  // These reject when GitHub or the database refuses the change, so callers must handle the error.
  /** `reviewResult` is the AI review to keep in history, or null when none was used. */
  submitReviewDecision: (
    action: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT',
    comment: string,
    reviewResult?: ReviewResult | null
  ) => Promise<void>;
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
  pipelineRunning: false,
  pipelineProgress: null,
  chatMessages: [],
  chatLoading: false,
  chatStreamingResponse: '',
  chatTool: null,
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
      aiTool: null,
      aiToolPaths: {},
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
        if (pullKey(pipelineProgress) !== pullKey(pullRef(pullRequest))) return;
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

    submitReviewDecision: async (action, comment, reviewResult = null) => {
      const { pullRequest } = get().activeReview;
      if (!pullRequest) throw new Error('The pull request is not loaded.');

      await window.electronAPI.submitDecision(
        pullRequest.repoOwner,
        pullRequest.repoName,
        pullRequest.prNumber,
        action,
        comment,
        reviewResult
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

    sendChatMessage: async (question, context, requestedTool) => {
      const { pullRequest, localPath } = get().activeReview;
      const tool = requestedTool ?? get().settings.aiTool;
      if (!pullRequest || !localPath || !tool) return;
      const generation = reviewGeneration;

      const addMessage = (role: ChatMessage['role'], content: string) =>
        patchActive(generation, (active) => ({
          chatMessages: [
            ...active.chatMessages,
            { role, content, timestamp: Date.now(), ...(role === 'assistant' && { tool }) },
          ],
          chatLoading: role === 'user',
          chatTool: tool,
          chatStreamingResponse: '',
        }));

      addMessage('user', question);

      const unsubscribe = window.electronAPI.onAssistantResponse((event) => {
        if (!isSameRun(event, { ...pullRef(pullRequest), tool })) return;
        patchActive(generation, (active) => ({ chatStreamingResponse: active.chatStreamingResponse + event.chunk }));
      });

      try {
        const fullResponse = await window.electronAPI.askAssistant(
          pullRequest.repoOwner,
          pullRequest.repoName,
          pullRequest.prNumber,
          question,
          context,
          tool
        );
        addMessage('assistant', fullResponse);
      } catch (err) {
        addMessage('assistant', `${TOOL_LABELS[tool]} could not answer: ${errorMessage(err)}`);
      } finally {
        unsubscribe();
      }
    },
  };
});
