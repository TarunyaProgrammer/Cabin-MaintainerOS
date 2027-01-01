import { create } from 'zustand';
import { AiToolId, PublicSettings, SettingsUpdate, Repository, PullRequest, ReviewSession, ReviewResult, DiscussionSummary, InlineComment, RepositoryContext, WorkerLog } from '@cabin/shared';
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
  /** Newest commit when the page was loaded. */
  headSha: string | null;
  loadedAt: number;
  discussionSummary: DiscussionSummary | null;
  repositoryContext: RepositoryContext | null;
  workerLogs: WorkerLog[];
  prCommitCount: number | null;
  unsignedCommitCount: number | null;
  /** Folder of the local copy. Null when there is none; nothing but "Open local folder" needs it. */
  localPath: string | null;
  /** Current step while a local copy is downloaded. */
  copyStep: string | null;
  copyError: string | null;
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
  downloadLocalCopy: () => Promise<void>;
  resetActiveReview: () => void;
  /** Uses the default tool unless another is given. */
  sendChatMessage: (question: string, context: string, tool?: AiToolId) => Promise<void>;

  // These reject when GitHub or the database refuses the change, so callers must handle the error.
  /** `reviewResult` is the AI review to keep in history, or null when none was used. */
  submitReviewDecision: (
    action: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT',
    comment: string,
    reviewResult?: ReviewResult | null,
    inline?: { comments: InlineComment[]; headSha: string }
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
  headSha: null,
  loadedAt: 0,
  discussionSummary: null,
  repositoryContext: null,
  workerLogs: [],
  prCommitCount: null,
  unsignedCommitCount: null,
  localPath: null,
  copyStep: null,
  copyError: null,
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
        // Taken before the request, so a commit pushed during it cannot make a newer review look old.
        const loadedAt = Date.now();
        const loaded = await window.electronAPI.loadReview(owner, repo, prNumber);
        patchActive(generation, () => ({ ...loaded, loadedAt, loadStatus: 'ready' }));
        const { id, ciStatus, mergeConflictStatus } = loaded.pullRequest;
        set((state) => ({
          reviews: state.reviews.map((review) => (review.id === id ? { ...review, ciStatus, mergeConflictStatus } : review)),
        }));
      } catch (err) {
        const message = errorMessage(err);
        patchActive(generation, () => ({
          loadStatus: isNotFoundError(message) ? 'not_found' : 'error',
          loadError: message,
        }));
        return;
      }
      try {
        const localPath = await window.electronAPI.getLocalPath(owner, repo);
        patchActive(generation, () => ({ localPath }));
      } catch (err) {
        console.error(err);
      }
    },

    downloadLocalCopy: async () => {
      const { pullRequest, copyStep } = get().activeReview;
      if (!pullRequest || copyStep !== null) return;
      const generation = reviewGeneration;
      const ref = pullRef(pullRequest);
      patchActive(generation, () => ({ copyStep: 'Starting', copyError: null }));

      const unsubscribe = window.electronAPI.onReviewProgress((event) => {
        if (pullKey(event) === pullKey(ref)) patchActive(generation, () => ({ copyStep: event.stepName }));
      });

      try {
        const { localPath } = await window.electronAPI.prepareLocalCopy(ref.owner, ref.repo, ref.prNumber);
        patchActive(generation, () => ({ localPath, copyStep: null }));
        await get().loadRepositories();
      } catch (err) {
        patchActive(generation, () => ({ copyStep: null, copyError: errorMessage(err) }));
      } finally {
        unsubscribe();
      }
    },

    submitReviewDecision: async (action, comment, reviewResult = null, inline) => {
      const { pullRequest } = get().activeReview;
      if (!pullRequest) throw new Error('The pull request is not loaded.');

      await window.electronAPI.submitDecision(
        pullRequest.repoOwner,
        pullRequest.repoName,
        pullRequest.prNumber,
        action,
        comment,
        reviewResult,
        inline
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
      const { pullRequest } = get().activeReview;
      const tool = requestedTool ?? get().settings.aiTool;
      if (!pullRequest || !tool) return;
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
