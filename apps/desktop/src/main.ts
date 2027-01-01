import { app, BrowserWindow, dialog, safeStorage } from 'electron';
import * as path from 'path';
import * as fs from 'fs';

// Import Cabin services
import { CabinDatabase } from '@cabin/database';
import { GitHubService } from '@cabin/github';
import { stopAllRuns } from '@cabin/providers';
import { ActivityService } from './activity-service';
import { InboxService } from './inbox-service';
import { ContributorService } from './contributor-service';
import { IssueService } from './issue-service';
import { KeyedLock } from './keyed-lock';
import { OpenIssuesReader } from './open-issues';
import { registerIpcHandlers } from './ipc';
import { IpcContext } from './ipc/context';
import { RepoRulesService } from './repo-rules-service';
import { SecureStorage, SettingsService } from './settings-service';
import { SyncService } from './sync-service';
import { AutoAssignService } from './auto-assign/auto-assign-service';
import { mayAutoAssign } from '@cabin/shared';
import { AutomationService } from './automation/automation-service';
import { createWindow, hardenWebContents, isTrustedSender } from './window';
import { createWorkspaceServices } from './workspace-setup';
import { createReviewQueue } from './review-queue/setup';
import { WritingStyleService } from './writing-style-service';

const INITIAL_SYNC_DELAY_MS = 3000;
const SYNC_INTERVAL_MS = 10 * 60 * 1000;
const USE_INTERVAL_MS = 60 * 1000;

let mainWindow: BrowserWindow | null = null;

// Initialize Cabin workspace paths
const userHome = process.env.HOME || process.env.USERPROFILE || '';
const cabinRoot = path.join(userHome, 'Cabin');
const dbDir = path.join(cabinRoot, 'settings');
const dbPath = path.join(dbDir, 'cabin.db');
const reposDir = path.join(cabinRoot, 'repositories');

const secureStorage: SecureStorage = {
  // On Linux "basic_text" is a hardcoded key, which protects nothing
  isEncryptionAvailable: () =>
    safeStorage.isEncryptionAvailable() &&
    !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'),
  encryptString: (plainText) => safeStorage.encryptString(plainText),
  decryptString: (encrypted) => safeStorage.decryptString(encrypted),
};

function openMainWindow(): BrowserWindow {
  const window = createWindow();
  mainWindow = window;
  window.on('closed', () => {
    mainWindow = null;
  });
  return window;
}

function showMainWindow(): BrowserWindow {
  const window = mainWindow ?? openMainWindow();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  return window;
}

function send(channel: string, payload: unknown) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

async function createContext(): Promise<IpcContext> {
  // Ensure workspace directories exist
  [dbDir, reposDir, path.join(cabinRoot, 'cache'), path.join(cabinRoot, 'logs')].forEach((dir) => {
    fs.mkdirSync(dir, { recursive: true });
  });

  const db = new CabinDatabase(dbPath);
  await db.initialize();

  const settings = new SettingsService(db, secureStorage);
  try {
    await settings.migrateLegacyToken();
  } catch (err: any) {
    // The plaintext row is only deleted after a verified encryption, so nothing is lost
    console.error('[Settings] Token migration failed:', err.message);
  }

  let github: { token: string; service: GitHubService } | null = null;
  const findGitHub = async (): Promise<GitHubService | null> => {
    const token = await settings.getToken();
    if (!token) return null;
    if (github?.token !== token) {
      github = { token, service: new GitHubService(token) };
    }
    return github.service;
  };

  const sync = new SyncService({
    db,
    getGitHub: findGitHub,
    onUpdated: (prs) => send('github:pending-updated', prs),
    onError: (message) => send('github:sync-error', message),
  });

  const inbox = new InboxService({
    db,
    getClient: async () => (await findGitHub())?.client ?? null,
    onUpdated: (snapshot) => {
      send('inbox:updated', snapshot);
      void reviews.updateHeads(snapshot.items, snapshot.fetchedAt);
      void automation.evaluateInBackground();
      void workspaceServices.notifications.update();
    },
  });

  const repoRules = new RepoRulesService(db, (rules) => {
    send('repo-rules:updated', rules);
    autoAssign.rulesChanged(rules);
    void automation.evaluateInBackground();
  });

  const openIssues = new OpenIssuesReader();
  const assignLock = new KeyedLock();

  const contributors: ContributorService = new ContributorService({
    db,
    openIssues,
    assignLock,
    onChanged: () => void issues.refreshAfterAction(),
    getGitHub: findGitHub,
    getInbox: () => inbox.refresh(),
    onUpdated: (snapshot) => {
      send('contributors:updated', snapshot);
      void autoAssign.run();
      void automation.evaluateInBackground();
      void workspaceServices.notifications.update();
    },
  });

  const issues = new IssueService({
    db,
    openIssues,
    assignLock,
    getClient: async () => (await findGitHub())?.client ?? null,
    getPolicy: () => contributors.getPolicy(),
    onUpdated: (snapshot) => {
      send('issues:updated', snapshot);
      void autoAssign.run();
    },
    onChanged: () => contributors.refreshAfterChange(),
  });

  const autoAssign = new AutoAssignService({
    db,
    openIssues,
    contributors,
    getClient: async () => (await findGitHub())?.client ?? null,
    getRules: () => repoRules.get(),
    onUpdated: (entries) => send('auto-assign:updated', entries),
  });

  const getGitHub = async () => {
    const service = await findGitHub();
    if (!service) throw new Error('No GitHub token is saved. Add one in Settings.');
    return service;
  };

  const automation = new AutomationService({
    db,
    getClient: async () => (await getGitHub()).client,
    getInbox: () => inbox.get(),
    getContributors: () => contributors.getSnapshot(),
    isAutoAssigned: async () => {
      const rules = await repoRules.get();
      return (ref) => mayAutoAssign(rules, ref);
    },
    onUpdated: () => send('automation:updated', null),
  });

  const workspaceServices = createWorkspaceServices({
    db,
    getClient: async () => (await findGitHub())?.client ?? null,
    getInbox: () => inbox.get(),
    getRules: () => repoRules.get(),
    send,
    showWindow: showMainWindow,
  });
  await workspaceServices.notifications.start();
  workspaceServices.notifications.collectCatchUp();

  const activity = new ActivityService({
    db,
    getClient: async () => (await findGitHub())?.client ?? null,
    getRules: () => repoRules.get(),
    notifications: workspaceServices.notifications,
    onUpdated: (status) => send('activity:updated', status),
  });
  await activity.start();

  const writingStyle = new WritingStyleService(db, async () => (await findGitHub())?.client ?? null);

  const reviews = createReviewQueue({
    db,
    settings,
    prefs: workspaceServices.prefs,
    writingStyle,
    getClient: async () => (await findGitHub())?.client ?? null,
    send,
    showWindow: showMainWindow,
  });

  return {
    db,
    settings,
    sync,
    inbox,
    contributors,
    issues,
    automation,
    reviews,
    repoRules,
    activity,
    autoAssign,
    writingStyle,
    ...workspaceServices,
    reposDir,
    getGitHub,
    send,
    isTrustedSender: (event) => isTrustedSender(event, mainWindow),
  };
}

async function start() {
  await app.whenReady();
  hardenWebContents();
  const ctx = await createContext();
  await ctx.reviews.start();
  app.on('will-quit', () => ctx.reviews.stop());
  registerIpcHandlers(ctx);
  const touch = () => void ctx.activity.touch();
  app.on('browser-window-focus', touch);
  app.on('browser-window-blur', touch);
  setInterval(() => BrowserWindow.getFocusedWindow() && touch(), USE_INTERVAL_MS);
  showMainWindow();

  // Trigger initial sync in background shortly after startup
  const syncAll = () => {
    void ctx.sync.syncInBackground();
    void ctx.inbox.refreshInBackground();
    const contributors = ctx.contributors.refreshInBackground(); // Shares the inbox refresh above
    // After the contributors, whose issue requests replace the comments they were made in
    void contributors
      .then(() => ctx.activity.refresh())
      .then(({ checkedAt, error }) => ctx.notifications.finishCatchUp(checkedAt !== null && !error));
    void ctx.issues.refreshInBackground(); // Shares its read of the issues with contributors
    void ctx.workspace.refreshInBackground();
  };
  setTimeout(syncAll, INITIAL_SYNC_DELAY_MS);
  setInterval(syncAll, SYNC_INTERVAL_MS);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      openMainWindow();
    }
  });
}

// -------------------------------------------------------------
// App Lifecycle
// -------------------------------------------------------------
app.setName('Cabin'); // Same keychain entry in development and packaged builds

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) showMainWindow();
  });

  start().catch((err) => {
    dialog.showErrorBox('Cabin could not start', err.message);
    app.quit();
  });
}

// AI tools run in their own process groups, so they would outlive the app
app.on('will-quit', stopAllRuns);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
