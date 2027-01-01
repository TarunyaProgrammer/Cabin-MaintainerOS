import { app, BrowserWindow, Menu, Notification } from 'electron';
import { CabinDatabase } from '@cabin/database';
import { GitHubService } from '@cabin/github';
import { InboxSnapshot, ItemRef, RepoRules } from '@cabin/shared';
import { buildMenuTemplate } from './menu';
import { DesktopNotification, NotificationService } from './notification-service';
import { PrefsService } from './prefs-service';
import { WorkspaceService } from './workspace-service';

const MAX_HELD_POPUPS = 20;

export interface WorkspaceServices {
  workspace: WorkspaceService;
  prefs: PrefsService;
  notifications: NotificationService;
}

export interface WorkspaceSetup {
  db: CabinDatabase;
  getClient(): Promise<GitHubService['client'] | null>;
  getInbox(): Promise<InboxSnapshot>;
  getRules(): Promise<RepoRules>;
  send(channel: string, payload: unknown): void;
  /** Brings the window to the front, and opens it first when it is closed. */
  showWindow(): BrowserWindow;
}

/** Also reaches a window that is still loading. */
export function sendWhenLoaded({ webContents }: BrowserWindow, channel: string, payload: unknown): void {
  if (webContents.isLoading()) {
    webContents.once('did-stop-loading', () => webContents.send(channel, payload));
  } else {
    webContents.send(channel, payload);
  }
}

/** Popups are referenced here, since a collected one loses its click handler. */
const popups = new Set<Notification>();

export function showPopup({ title, body, ref }: DesktopNotification, onClick: (ref: ItemRef | null) => void): void {
  if (!Notification.isSupported()) return;
  // Linux desktops read markup in the body
  const text = process.platform === 'linux' ? body.replace(/[<>&]/g, '') : body;
  const popup = new Notification({ title, body: text });
  popups.add(popup);
  if (popups.size > MAX_HELD_POPUPS) popups.delete(popups.values().next().value!);
  popup.on('click', () => {
    popups.delete(popup);
    onClick(ref);
  });
  popup.show();
}

export function createWorkspaceServices(setup: WorkspaceSetup): WorkspaceServices {
  const { db, getClient, getInbox, getRules, send, showWindow } = setup;
  const workspace = new WorkspaceService({
    db,
    getClient,
    onUpdated: (overview) => send('workspace:updated', overview),
  });
  const prefs = new PrefsService(db, getInbox);
  const notifications = new NotificationService({
    db,
    prefs,
    getRules,
    show: (notification) =>
      showPopup(notification, (ref) => {
        const window = showWindow();
        if (ref) sendWhenLoaded(window, 'app:navigate', ref);
      }),
    setBadge: (count) => app.setBadgeCount(count),
    onUpdated: (list) => send('notifications:updated', list),
  });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      buildMenuTemplate({
        appName: app.name,
        isMac: process.platform === 'darwin',
        isDevelopment: !app.isPackaged,
        sendCommand: (command) => sendWhenLoaded(showWindow(), 'app:command', command),
      })
    )
  );
  return { workspace, prefs, notifications };
}
