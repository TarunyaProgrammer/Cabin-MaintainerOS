import { BrowserWindow } from 'electron';
import { CabinDatabase } from '@cabin/database';
import { GitHubService } from '@cabin/github';
import { resolveAiTool } from '../ai-tool';
import { isQuietHour } from '../notification-service';
import { PrefsService } from '../prefs-service';
import { SettingsService } from '../settings-service';
import { WritingStyleService } from '../writing-style-service';
import { sendWhenLoaded, showPopup } from '../workspace-setup';
import { BatchSummary, ReviewQueueService } from './review-queue-service';

export interface ReviewQueueSetup {
  db: CabinDatabase;
  settings: SettingsService;
  prefs: PrefsService;
  writingStyle: WritingStyleService;
  getClient(): Promise<GitHubService['client'] | null>;
  send(channel: string, payload: unknown): void;
  showWindow(): BrowserWindow;
}

export function describeBatch({ ready, failed }: BatchSummary): string {
  const reviews = (count: number) => `${count} review${count === 1 ? '' : 's'}`;
  if (ready === 0) return `${reviews(failed)} failed`;
  return `${reviews(ready)} ready${failed > 0 ? `, ${failed} failed` : ''}`;
}

export function createReviewQueue({
  db,
  settings,
  prefs,
  writingStyle,
  getClient,
  send,
  showWindow,
}: ReviewQueueSetup) {
  const notify = async (summary: BatchSummary) => {
    if (BrowserWindow.getFocusedWindow()) return;
    if (isQuietHour((await prefs.getPrefs()).quietHours, new Date().getHours())) return;
    showPopup({ title: 'AI reviews finished', body: describeBatch(summary), ref: null }, () =>
      sendWhenLoaded(showWindow(), 'reviews:open', null)
    );
  };

  return new ReviewQueueService({
    db,
    getClient,
    getStyle: () => writingStyle.getForWriting(),
    resolveTool: (requested) => resolveAiTool(settings, requested),
    onUpdated: (jobs) => send('reviews:updated', jobs),
    onLog: (event) => send('review:log-update', event),
    onBatchFinished: (summary) => {
      notify(summary).catch((err) => console.error('[Reviews] Notification failed:', err.message));
    },
  });
}
