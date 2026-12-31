import type { MenuItemConstructorOptions } from 'electron';

// Same order as NAVIGATION in packages/ui/src/components/shell/navigation.ts
const SECTIONS = ['Dashboard', 'Inbox', 'Review Queue', 'Repositories', 'Contributors', 'Automation', 'History'];

export interface MenuOptions {
  appName: string;
  isMac: boolean;
  isDevelopment: boolean;
  sendCommand(command: string): void;
}

/** There is no reload role: CmdOrCtrl+R refreshes the data instead of the page. */
export function buildMenuTemplate({ appName, isMac, isDevelopment, sendCommand }: MenuOptions): MenuItemConstructorOptions[] {
  const separator: MenuItemConstructorOptions = { type: 'separator' };
  const command = (label: string, accelerator: string, name: string): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: () => sendCommand(name),
  });
  const settings = command('Settings…', 'CmdOrCtrl+,', 'settings');

  const appMenu: MenuItemConstructorOptions = {
    label: appName,
    submenu: [
      { role: 'about' },
      separator,
      settings,
      separator,
      { role: 'services' },
      separator,
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      separator,
      { role: 'quit' },
    ],
  };
  const fileMenu: MenuItemConstructorOptions = isMac
    ? { role: 'fileMenu' }
    : { label: 'File', submenu: [settings, separator, { role: 'quit' }] };
  const sections = SECTIONS.map((label, index) =>
    command(label, `CmdOrCtrl+${index + 1}`, `go:${index + 1}`)
  );
  const developerItems: MenuItemConstructorOptions[] = isDevelopment ? [separator, { role: 'toggleDevTools' }] : [];

  return [
    ...(isMac ? [appMenu] : []),
    fileMenu,
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        command('Command Palette…', 'CmdOrCtrl+K', 'palette'),
        command('Refresh from GitHub', 'CmdOrCtrl+R', 'refresh'),
        separator,
        { label: 'Go To', submenu: sections },
        separator,
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        separator,
        { role: 'togglefullscreen' },
        ...developerItems,
      ],
    },
    { role: 'windowMenu' },
  ];
}
