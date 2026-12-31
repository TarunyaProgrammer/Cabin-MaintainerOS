import { beforeEach, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({ focused: null as object | null, popups: [] as any[] }));
vi.mock('electron', () => ({
  BrowserWindow: { getFocusedWindow: () => electron.focused },
  Notification: class {
    static isSupported = () => true;
    handlers: Record<string, () => void> = {};
    constructor(public options: { title: string; body: string }) {}
    on(event: string, handler: () => void) { this.handlers[event] = handler; }
    show() { electron.popups.push(this); }
  },
}));
const captured = vi.hoisted(() => ({ deps: null as any }));
vi.mock('../src/review-queue/review-queue-service', () => ({
  ReviewQueueService: class { constructor(deps: unknown) { captured.deps = deps; } },
}));

import { createReviewQueue } from '../src/review-queue/setup';

let quietHours: { from: number; to: number } | null;
const webContents = { isLoading: () => false, send: vi.fn() };

async function finishBatch(ready: number, failed: number) {
  captured.deps.onBatchFinished({ ready, failed });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return electron.popups.map((popup) => popup.options.body);
}

beforeEach(() => {
  electron.focused = null;
  electron.popups = [];
  quietHours = null;
  createReviewQueue({ prefs: { getPrefs: async () => ({ quietHours }) }, showWindow: () => ({ webContents }) } as any);
});

it.each([
  [3, 1, '3 reviews ready, 1 failed'],
  [1, 0, '1 review ready'],
  [0, 2, '2 reviews failed'],
])('tells about %i ready and %i failed', async (ready, failed, text) => {
  expect(await finishBatch(ready, failed)).toEqual([text]);
  electron.popups[0].handlers.click();
  expect(webContents.send).toHaveBeenCalledWith('reviews:open', null);
});

it('stays silent while the window is focused and in quiet hours', async () => {
  electron.focused = {};
  expect(await finishBatch(1, 0)).toEqual([]);
  electron.focused = null;
  const hour = new Date().getHours();
  quietHours = { from: hour, to: (hour + 1) % 24 };
  expect(await finishBatch(1, 0)).toEqual([]);
});
