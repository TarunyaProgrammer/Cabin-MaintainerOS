import { CabinDatabase } from '@cabin/database';
import {
  AppNotification,
  ContributorSnapshot,
  InboxItem,
  InboxSnapshot,
  ItemRef,
  NotificationKind,
  WorkspacePrefs,
} from '@cabin/shared';
import { KeyedLock } from './keyed-lock';
import { isSameItem, PrefsService } from './prefs-service';

const DOCUMENT_KEY = 'notifications';
const MAX_KEPT = 200;
const MAX_TITLE_CHARS = 140;
const MAX_SEPARATE_POPUPS = 3;
/** GitHub's search index can lag, so an item may show up in a later snapshot than its creation time suggests. */
const INDEX_LAG_MS = 60 * 60 * 1000;

const KIND_LABELS: Record<NotificationKind, [one: string, many: string]> = {
  new_pull_request: ['new pull request', 'new pull requests'],
  ci_needs_approval: ['CI approval needed', 'CI approvals needed'],
  ready_to_merge: ['pull request ready to merge', 'pull requests ready to merge'],
  claim_requested: ['issue request', 'issue requests'],
  contributor_updated: ['updated pull request', 'updated pull requests'],
};

const isSameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const itemKey = ({ owner, repo, number }: ItemRef) => `${owner}/${repo}#${number}`;

/** Contributor text without line breaks, control characters and invisible direction marks. */
export function toPlainTitle(text: string): string {
  const plain = text
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/gu, '')
    .trim();
  const characters = [...plain];
  return characters.length > MAX_TITLE_CHARS ? `${characters.slice(0, MAX_TITLE_CHARS - 1).join('')}…` : plain;
}

/**
 * What changed between two snapshots, newest snapshot time first. A snapshot without a
 * predecessor is only a baseline. Ids depend on the event alone, so the same event never gets two.
 */
export function diffNotifications(
  previousInbox: InboxSnapshot | null,
  nextInbox: InboxSnapshot,
  previousContributors: ContributorSnapshot | null | undefined,
  nextContributors: ContributorSnapshot | null | undefined,
  viewerLogin: string
): AppNotification[] {
  const found = new Map<string, AppNotification>();
  const add = (kind: NotificationKind, ref: ItemRef, event: string, text: string, createdAt: string) => {
    const id = [kind, itemKey(ref), event].filter(Boolean).join(':');
    const { owner, repo, number } = ref;
    found.set(id, { id, kind, title: toPlainTitle(text), ref: { owner, repo, number }, createdAt, read: false });
  };

  if (previousInbox?.fetchedAt && nextInbox.fetchedAt) {
    const { fetchedAt } = nextInbox;
    const newSince = Date.parse(previousInbox.fetchedAt) - INDEX_LAG_MS;
    const previousItems = new Map(previousInbox.items.map((item) => [itemKey(item), item]));
    for (const item of nextInbox.items) {
      if (isSameLogin(item.author, viewerLogin)) continue;
      const previous: InboxItem | undefined = previousItems.get(itemKey(item));
      // An old item that was missing before, e.g. after a partial sync or an account change, is no news
      if (!previous && Date.parse(item.createdAt) < newSince) continue;

      if (item.nextAction === 'merge' && previous?.nextAction !== 'merge') {
        add('ready_to_merge', item, item.headSha, `Ready to merge: ${item.title}`, fetchedAt);
      }
      if (item.authorIsBot) continue;
      if (!previous) {
        add('new_pull_request', item, '', `${item.author} opened: ${item.title}`, fetchedAt);
      } else if (previous.headSha !== item.headSha) {
        add('contributor_updated', item, item.headSha, `${item.author} pushed to: ${item.title}`, fetchedAt);
      }
      const wasHeld = previous?.headSha === item.headSha && previous.runsAwaitingApproval.length > 0;
      if (item.runsAwaitingApproval.length > 0 && !wasHeld) {
        add('ci_needs_approval', item, item.headSha, `CI needs your approval: ${item.title}`, fetchedAt);
      }
    }
  }

  if (previousContributors?.fetchedAt && nextContributors?.fetchedAt) {
    const { fetchedAt } = nextContributors;
    const newSince = Date.parse(previousContributors.fetchedAt) - INDEX_LAG_MS;
    const requestKey = (ref: ItemRef, login: string) => `${itemKey(ref)}:${login.toLowerCase()}`;
    const known = new Set(
      previousContributors.claims.flatMap((claim) => claim.requests.map(({ login }) => requestKey(claim, login)))
    );
    for (const claim of nextContributors.claims) {
      for (const { login, requestedAt } of claim.requests) {
        if (isSameLogin(login, viewerLogin) || login.endsWith('[bot]')) continue;
        if (known.has(requestKey(claim, login)) || Date.parse(requestedAt) < newSince) continue;
        const event = `${login.toLowerCase()}:${requestedAt}`;
        add('claim_requested', claim, event, `${login} asks to work on: ${claim.title}`, fetchedAt);
      }
    }
  }

  return [...found.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** `from` is included and `to` is not. Equal hours mean no quiet time. */
export function isQuietHour(quietHours: WorkspacePrefs['quietHours'], hour: number): boolean {
  if (!quietHours) return false;
  const { from, to } = quietHours;
  return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
}

export interface DesktopNotification {
  title: string;
  body: string;
  /** Opened on click. Null only brings the window to the front. */
  ref: ItemRef | null;
}

const countOf = (kind: NotificationKind, count: number) => `${count} ${KIND_LABELS[kind][count === 1 ? 0 : 1]}`;

export function toDesktopNotifications(notifications: AppNotification[]): DesktopNotification[] {
  if (notifications.length <= MAX_SEPARATE_POPUPS) {
    return notifications.map(({ ref, title }) => ({ title: itemKey(ref), body: title, ref }));
  }
  const counts = new Map<NotificationKind, number>();
  notifications.forEach(({ kind }) => counts.set(kind, (counts.get(kind) ?? 0) + 1));
  return [
    {
      title: `${notifications.length} updates in Cabin`,
      body: [...counts].map(([kind, count]) => countOf(kind, count)).join(', '),
      ref: null,
    },
  ];
}

export interface NotificationDependencies {
  db: Pick<CabinDatabase, 'getDocument' | 'saveDocument'>;
  prefs: Pick<PrefsService, 'getPrefs' | 'getSnoozes'>;
  show(notification: DesktopNotification): void;
  setBadge(count: number): void;
  onUpdated(notifications: AppNotification[]): void;
}

interface Sources {
  inbox: InboxSnapshot | null;
  contributors: ContributorSnapshot | null;
}

export class NotificationService {
  private lock = new KeyedLock();
  private previous: Sources = { inbox: null, contributors: null };

  constructor(private deps: NotificationDependencies) {}

  /** Remembers the stored snapshots as the baseline. Call before anything can refresh them. */
  async start(): Promise<void> {
    this.previous = await this.readSources();
    await this.updateBadge();
  }

  /** Newest first. */
  async list(): Promise<AppNotification[]> {
    const stored = await this.deps.db.getDocument<AppNotification[]>(DOCUMENT_KEY);
    return Array.isArray(stored) ? stored : [];
  }

  markRead(ids: string[] | 'all'): Promise<AppNotification[]> {
    return this.lock.run(DOCUMENT_KEY, async () => {
      const notifications = (await this.list()).map((notification) =>
        ids === 'all' || ids.includes(notification.id) ? { ...notification, read: true } : notification
      );
      await this.deps.db.saveDocument(DOCUMENT_KEY, notifications);
      this.deps.onUpdated(notifications);
      return notifications;
    });
  }

  /** Call after a snapshot was stored. Failures are logged and retried with the next snapshot. */
  async update(): Promise<void> {
    try {
      await this.lock.run(DOCUMENT_KEY, () => this.compareAndNotify());
    } catch (err: any) {
      console.error('[Notifications] Update failed:', err.message);
    }
    await this.updateBadge();
  }

  /** The number of inbox items that wait for the maintainer. */
  async updateBadge(): Promise<void> {
    try {
      const { inbox } = await this.readSources();
      const snoozes = await this.deps.prefs.getSnoozes();
      const waiting = (inbox?.items ?? []).filter(
        (item) =>
          ['approve_ci', 'review', 'merge'].includes(item.nextAction) &&
          !snoozes.some((snooze) => isSameItem(snooze, item))
      );
      this.deps.setBadge(waiting.length);
    } catch (err: any) {
      console.error('[Notifications] Badge update failed:', err.message);
    }
  }

  private async readSources(): Promise<Sources> {
    return {
      inbox: await this.deps.db.getDocument<InboxSnapshot>('inbox'),
      contributors: await this.deps.db.getDocument<ContributorSnapshot>('contributors'),
    };
  }

  private async compareAndNotify(): Promise<void> {
    const { previous } = this;
    const next = await this.readSources();
    if (!next.inbox) return;

    // The inbox holds only repositories the viewer owns
    const viewerLogin = (next.inbox.items[0] ?? next.contributors?.claims[0])?.owner ?? '';
    const stored = await this.list();
    const knownIds = new Set(stored.map(({ id }) => id));
    const fresh = diffNotifications(
      previous.inbox,
      next.inbox,
      previous.contributors,
      next.contributors,
      viewerLogin
    ).filter(({ id }) => !knownIds.has(id));

    if (fresh.length > 0) {
      const notifications = [...fresh, ...stored].slice(0, MAX_KEPT);
      await this.deps.db.saveDocument(DOCUMENT_KEY, notifications);
      this.deps.onUpdated(notifications);
    }
    this.previous = { inbox: next.inbox, contributors: next.contributors ?? previous.contributors };
    if (fresh.length > 0) await this.showOnDesktop(fresh);
  }

  private async showOnDesktop(fresh: AppNotification[]): Promise<void> {
    const prefs = await this.deps.prefs.getPrefs();
    if (isQuietHour(prefs.quietHours, new Date().getHours())) return;
    const snoozes = await this.deps.prefs.getSnoozes();
    const wanted = fresh.filter(
      ({ kind, ref }) =>
        prefs.desktopNotifications.includes(kind) && !snoozes.some((snooze) => isSameItem(snooze, ref))
    );
    toDesktopNotifications(wanted).forEach((notification) => this.deps.show(notification));
  }
}
