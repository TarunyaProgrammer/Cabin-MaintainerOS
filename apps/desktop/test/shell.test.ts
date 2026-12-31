import { expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { buildMenuTemplate } from '../src/menu';
import { readWindowState, resolveWindowBounds } from '../src/window-state';

const flatten = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((entry) => [entry, ...(Array.isArray(entry.submenu) ? flatten(entry.submenu) : [])]);

it('offers the edit menu and commands, but never a page reload', () => {
  const sendCommand = vi.fn();
  const items = flatten(buildMenuTemplate({ appName: 'Cabin', isMac: true, isDevelopment: false, sendCommand }));
  const roles = items.map(({ role }) => role);
  expect(roles).toEqual(expect.arrayContaining(['editMenu', 'windowMenu', 'quit']));
  for (const role of ['reload', 'forceReload', 'toggleDevTools', 'viewMenu']) expect(roles).not.toContain(role);

  const press = (accelerator: string) => (items.find((entry) => entry.accelerator === accelerator)!.click as any)();
  ['K', 'R', ',', '1', '7'].forEach((key) => press(`CmdOrCtrl+${key}`));
  expect(sendCommand.mock.calls.flat()).toEqual(['palette', 'refresh', 'settings', 'go:1', 'go:7']);
  const sections = items.filter(({ accelerator }) => /^CmdOrCtrl\+\d$/.test(accelerator ?? '')).map(({ label }) => label);
  expect(sections).toEqual(['Dashboard', 'Inbox', 'Issues', 'Review Queue', 'Repositories', 'Contributors', 'Automation']);
});

it('restores a window only where it can be reached', () => {
  const primary = { x: 0, y: 25, width: 1440, height: 875 };
  const second = { x: 1440, y: 0, width: 1920, height: 1080 };
  const state = { x: 1600, y: 100, width: 1200, height: 800, isMaximized: false };
  expect(resolveWindowBounds(null, [primary])).toEqual({ width: 1440, height: 875 });
  expect(resolveWindowBounds(state, [primary, second])).toEqual({ x: 1600, y: 100, width: 1200, height: 800 });
  expect(resolveWindowBounds(state, [primary])).toEqual({ width: 1200, height: 800 });
  expect(resolveWindowBounds({ ...state, x: 0, width: 200, height: 100 }, [second])).toEqual({ width: 960, height: 640 });
  expect(readWindowState('/does/not/exist')).toBeNull();
});
