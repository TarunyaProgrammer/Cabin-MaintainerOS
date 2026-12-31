import * as fs from 'fs';
import type { BrowserWindow, Rectangle } from 'electron';
import { z } from 'zod';

export const MIN_WIDTH = 960;
export const MIN_HEIGHT = 640;
const DEFAULT_SIZE = { width: 1440, height: 900 };
const MIN_VISIBLE_WIDTH = 120; // Enough of the title bar to drag the window back
const TITLE_BAR_HEIGHT = 40;
const SAVE_DELAY_MS = 500;

const WindowStateSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  isMaximized: z.boolean(),
});
export type WindowState = z.infer<typeof WindowStateSchema>;

export function readWindowState(file: string): WindowState | null {
  try {
    return WindowStateSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null; // First start, or an unreadable file
  }
}

function isReachable(state: WindowState, area: Rectangle): boolean {
  const visibleWidth = Math.min(state.x + state.width, area.x + area.width) - Math.max(state.x, area.x);
  return (
    visibleWidth >= MIN_VISIBLE_WIDTH && state.y >= area.y && state.y + TITLE_BAR_HEIGHT <= area.y + area.height
  );
}

/** Without a position, Electron centers the window. The first work area is the primary display's. */
export function resolveWindowBounds(state: WindowState | null, workAreas: Rectangle[]): Partial<Rectangle> {
  const area = state && workAreas.find((candidate) => isReachable(state, candidate));
  const limit = area || workAreas[0];
  const { width, height } = state ?? DEFAULT_SIZE;
  const size = {
    width: Math.max(MIN_WIDTH, Math.min(width, limit?.width ?? width)),
    height: Math.max(MIN_HEIGHT, Math.min(height, limit?.height ?? height)),
  };
  return area ? { x: state.x, y: state.y, ...size } : size;
}

/** Saves after every move or resize, and once more on close. */
export function trackWindowState(window: BrowserWindow, file: string): void {
  let timer: NodeJS.Timeout | undefined;
  const save = () => {
    clearTimeout(timer);
    if (window.isDestroyed()) return;
    const state: WindowState = { ...window.getNormalBounds(), isMaximized: window.isMaximized() };
    try {
      fs.writeFileSync(file, JSON.stringify(state));
    } catch (err: any) {
      console.error('[Window] Could not save the window position:', err.message);
    }
  };
  const saveSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(save, SAVE_DELAY_MS);
  };
  window.on('resize', saveSoon);
  window.on('move', saveSoon);
  window.on('close', save);
}
