import { app, BrowserWindow, IpcMainInvokeEvent, session, shell } from 'electron';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { isAppUrl, toSafeExternalUrl } from './validators';

const DEV_URL = 'http://localhost:5173';
// electron-builder copies packages/ui/dist to ui/dist, next to this package's dist
const INDEX_HTML = path.join(__dirname, '../ui/dist/index.html');

function getAppUrl(): string {
  return app.isPackaged ? pathToFileURL(INDEX_HTML).href : DEV_URL;
}

export function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    backgroundColor: '#0F0F11', // Dark background to match Raycast/Linear theme
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  window.loadURL(getAppUrl()).catch((err) => console.error('[Window] Could not load the UI:', err.message));
  if (!app.isPackaged) {
    window.webContents.openDevTools();
  }
  return window;
}

/** Keeps every page inside the app and refuses browser permissions. Call before creating windows. */
export function hardenWebContents(): void {
  app.on('web-contents-created', (_event, contents) => {
    // Links in rendered markdown open a new window: hand https ones to the browser
    contents.setWindowOpenHandler(({ url }) => {
      const safeUrl = toSafeExternalUrl(url);
      if (safeUrl) void shell.openExternal(safeUrl);
      return { action: 'deny' };
    });

    contents.on('will-frame-navigate', (event) => {
      if (!isAppUrl(event.url, getAppUrl())) event.preventDefault();
    });
    contents.on('will-redirect', (event) => {
      if (!isAppUrl(event.url, getAppUrl())) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });

  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
}

export function isTrustedSender(event: IpcMainInvokeEvent, window: BrowserWindow | null): boolean {
  const frame = event.senderFrame;
  return (
    !!window &&
    !!frame &&
    event.sender === window.webContents &&
    frame.parent === null &&
    isAppUrl(frame.url, getAppUrl())
  );
}
