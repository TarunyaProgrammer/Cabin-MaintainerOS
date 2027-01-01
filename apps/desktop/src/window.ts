import { app, BrowserWindow, IpcMainInvokeEvent, screen, session, shell } from 'electron';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { isAppUrl, toSafeExternalUrl } from './validators';
import { MIN_HEIGHT, MIN_WIDTH, readWindowState, resolveWindowBounds, trackWindowState } from './window-state';

const DEV_URL = 'http://localhost:5173';
// electron-builder copies packages/ui/dist to ui/dist, next to this package's dist
const INDEX_HTML = path.join(__dirname, '../ui/dist/index.html');

// "npm start" opens the built interface, so it needs no second process
const BUILT_INDEX_HTML = path.join(__dirname, '../../../packages/ui/dist/index.html');

function getAppUrl(): string {
  if (app.isPackaged) return pathToFileURL(INDEX_HTML).href;
  return process.env.CABIN_UI === 'built' ? pathToFileURL(BUILT_INDEX_HTML).href : DEV_URL;
}

export function createWindow(): BrowserWindow {
  const stateFile = path.join(app.getPath('userData'), 'window-state.json');
  const state = readWindowState(stateFile);
  const primary = screen.getPrimaryDisplay();
  const displays = [primary, ...screen.getAllDisplays().filter((display) => display.id !== primary.id)];
  const window = new BrowserWindow({
    ...resolveWindowBounds(state, displays.map((display) => display.workArea)),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    backgroundColor: '#dcdcdc',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 24, y: 24 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  if (state?.isMaximized) window.maximize();
  trackWindowState(window, stateFile);

  window.loadURL(getAppUrl()).catch((err) => console.error('[Window] Could not load the UI:', err.message));
  if (process.env.CABIN_DEVTOOLS === '1') {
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
