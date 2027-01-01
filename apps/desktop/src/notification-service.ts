import { CabinDatabase } from '@cabin/database';
import {
  ActivityEvent,
  AppNotification,
  ContributorSnapshot,
  DesktopTrigger,
  InboxItem,
  InboxSnapshot,
  ItemRef,
  mayNotify,
  NotificationKind,
  RepoRules,
  WorkspacePrefs,
} from '@cabin/shared';
import { KeyedLock } from './keyed-lock';
import { isSameItem, PrefsService } from './prefs-service';

const DOCUMENT_KEY = 'notifications';
/** Enough for a busy week in many repositories. */
export const MAX_KEPT_NOTIFICATIONS = 1000;
const MAX_TITLE_CHARS = 140;
const MAX_EXCERPT_CHARS = 200;
const MAX_SEPARATE_POPUPS = 3;
/** GitHub's search index can lag, so an item may show up in a later snapshot than its creation time suggests. */
const INDEX_LAG_MS = 60 * 60 * 1000;

const TRIGGER_LABELS: Record<DesktopTrigger, [one: string, many: string]> = {
  new_pull_request: ['new pull request', 'new pull requests'],
  ci_needs_approval: ['CI approval needed', 'CI approvals needed'],
  ready_to_merge: ['pull request ready to merge', 'pull requests ready to merge'],
  claim_requested: ['issue request', 'issue requests'],
  contributor_updated: ['updated pull request', 'updated pull requests'],
  new_comment: ['comment', 'comments'],
  review_submitted: ['review', 'reviews'],
  review_comment: ['review comment', 'review comments'],
  new_issue: ['new issue', 'new issues'],
  issue_closed: ['closed issue', 'closed issues'],
  pull_request_merged: ['merged pull request', 'merged pull requests'],
  pull_request_closed: ['closed pull request', 'closed pull requests'],
  needs_reply: ['comment that needs your reply', 'comments that need your reply'],
};

const ACTIVITY_VERBS: Partial<Record<NotificationKind, string>> = {
  new_comment: 'commented on',
  review_submitted: 'reviewed',
  review_comment: 'commented on the code of',
  new_issue: 'opened',
  issue_closed: 'closed',
  pull_request_merged: 'merged',
  pull_request_closed: 'closed',
};

const isSameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const itemKey = ({ owner, repo, number }: ItemRef) => `${owner}/${repo}#${number}`;
const notificationId = (kind: NotificationKind, ref: ItemRef, event: string) =>
  [kind, itemKey(ref), event].filter(Boolean).join(':');
const claimEvent = (login: string, at: string) => `${login.toLowerCase()}:${at}`;

/** Contributor text without line breaks, control characters and invisible direction marks. */
export function toPlainTitle(text: string, maxChars: number = MAX_TITLE_CHARS): string {
  const plain = text
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/gu, '')
    .trim();
  const characters = [...plain];
  return characters.length > maxChars ? `${characters.slice(0, maxChars - 1).join('')}…` : plain;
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
  const add = (
    kind: NotificationKind,
    ref: ItemRef,
    event: string,
    text: string,
    createdAt: string,
    details: Partial<AppNotification> = { itemType: 'pull_request' }
  ) => {
    const id = notificationId(kind, ref, event);
    const { owner, repo, number } = ref;
    found.set(id, { id, kind, title: toPlainTitle(text), ref: { owner, repo, number }, createdAt, read: false, ...details });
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
      for (const { login, requestedAt, commentUrl, excerpt } of claim.requests) {
        if (isSameLogin(login, viewerLogin) || login.endsWith('[bot]')) continue;
        if (known.has(requestKey(claim, login)) || Date.parse(requestedAt) < newSince) continue;
        add('claim_requested', claim, claimEvent(login, requestedAt), `${login} asks to work on: ${claim.title}`, fetchedAt, {
          itemType: 'issue',
          actor: login,
          url: commentUrl,
          excerpt: toPlainTitle(excerpt ?? '', MAX_EXCERPT_CHARS),
        });
      }
    }
  }

  return [...found.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function toNotification(event: ActivityEvent, foundAt: string): AppNotification {
  const { kind, key, ref, itemType, itemTitle, actor, url, excerpt, needsReply, at } = event;
  return {
    id: notificationId(kind, ref, key),
    kind,
    title: toPlainTitle(`${actor} ${ACTIVITY_VERBS[kind] ?? 'updated'} #${ref.number}: ${itemTitle}`),
    ref,
    createdAt: at,
    read: false,
    itemType,
    actor,
    url,
    excerpt: toPlainTitle(excerpt, MAX_EXCERPT_CHARS),
    needsReply,
    foundAt,
  };
}

/**
 * Newest first. A comment that asks for an issue is already listed as the request, so it is
 * dropped, whichever of the two was found first. What else it asks stays marked on the request.
 */
export function mergeNotifications(stored: AppNotification[], fresh: AppNotification[]): AppNotification[] {
  const all = new Map([...fresh, ...stored].map((notification) => [notification.id, notification]));
  for (const { id, kind, ref, actor, createdAt, needsReply } of [...all.values()]) {
    if (kind !== 'new_comment' || !actor) continue;
    const claimId = notificationId('claim_requested', ref, claimEvent(actor, createdAt));
    const claim = all.get(claimId);
    if (!claim) continue;
    all.delete(id);
    if (needsReply) all.set(claimId, { ...claim, needsReply });
  }
  return [...all.values()]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, MAX_KEPT_NOTIFICATIONS);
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

function countByTrigger(notifications: AppNotification[]): string {
  const counts = new Map<DesktopTrigger, number>();
  for (const { kind, needsReply } of notifications) {
    const trigger = needsReply ? 'needs_reply' : kind;
    counts.set(trigger, (counts.get(trigger) ?? 0) + 1);
  }
  return [...counts]
    .sort(([a], [b]) => Number(b === 'needs_reply') - Number(a === 'needs_reply'))
    .map(([trigger, count]) => `${count} ${TRIGGER_LABELS[trigger][count === 1 ? 0 : 1]}`)
    .join(', ');
}

/** One popup for everything that happened before this start. */
export function toCatchUpNotification(notifications: AppNotification[]): DesktopNotification {
  if (notifications.length === 1) return toDesktopNotifications(notifications)[0];
  return {
    title: `While you were away: ${notifications.length} updates`,
    body: countByTrigger(notifications),
    ref: null,
  };
}

export function toDesktopNotifications(notifications: AppNotification[]): DesktopNotification[] {
  if (notifications.length <= MAX_SEPARATE_POPUPS) {
    return notifications.map(({ ref, title }) => ({ title: itemKey(ref), body: title, ref }));
  }
  return [
    {
      title: `${notifications.length} updates in Cabin`,
      body: countByTrigger(notifications),
      ref: null,
    },
  ];
}

export interface NotificationDependencies {
  db: Pick<CabinDatabase, 'getDocument' | 'saveDocument'>;
  prefs: Pick<PrefsService, 'getPrefs' | 'getSnoozes'>;
  getRules(): Promise<RepoRules>;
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
  /** Ids found since the start, while their popup is held back. */
  private catchUp: Set<string> | null = null;

  constructor(private deps: NotificationDependencies) {}

  /** Remembers the stored snapshots as the baseline. Call before anything can refresh them. */
  async start(): Promise<void> {
    this.previous = await this.readSources();
    await this.updateBadge();
  }

  /** Holds popups back until `finishCatchUp`, which shows one for all of them. */
  collectCatchUp(): void {
    this.catchUp = new Set();
  }

  /** `complete` is false when GitHub could not be read. With nothing found, the next round is then the catch-up. */
  async finishCatchUp(complete: boolean): Promise<void> {
    try {
      await this.lock.run(DOCUMENT_KEY, async () => {
        const ids = this.catchUp;
        if (!ids || (!complete && ids.size === 0)) return;
        this.catchUp = null;
        const wanted = await this.wantedOnDesktop((await this.list()).filter(({ id, read }) => ids.has(id) && !read));
        if (wanted.length > 0) this.deps.show(toCatchUpNotification(wanted));
      });
    } catch (err: any) {
      console.error('[Notifications] Catch-up failed:', err.message);
    }
  }

  /**
   * Stores what happened in the repositories. Rejects when that fails, so the caller can try again.
   * `answers` are the user's own latest comments, which settle every question before them.
   */
  addActivity(events: ActivityEvent[], answers: { ref: ItemRef; at: string }[]): Promise<void> {
    return this.lock.run(DOCUMENT_KEY, async () => {
      const foundAt = new Date().toISOString();
      const answeredAt = new Map(answers.map(({ ref, at }) => [itemKey(ref), Date.parse(at)]));
      const stored = await this.list();
      const settled = stored.map((notification) =>
        notification.needsReply && (answeredAt.get(itemKey(notification.ref)) ?? 0) >= Date.parse(notification.createdAt)
          ? { ...notification, needsReply: false }
          : notification
      );
      await this.store(stored, settled, events.map((event) => toNotification(event, foundAt)));
    });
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
    const rules = await this.deps.getRules();
    const found = diffNotifications(
      previous.inbox,
      next.inbox,
      previous.contributors,
      next.contributors,
      viewerLogin
    ).filter(({ ref }) => mayNotify(rules, ref));
    const stored = await this.list();
    await this.store(stored, stored, found, () => {
      this.previous = { inbox: next.inbox, contributors: next.contributors ?? previous.contributors };
    });
  }

  /** `settled` is `stored` with changes to known entries. Popups follow only after everything was saved. */
  private async store(
    stored: AppNotification[],
    settled: AppNotification[],
    found: AppNotification[],
    onSaved: () => void = () => {}
  ): Promise<void> {
    const knownIds = new Set(stored.map(({ id }) => id));
    const merged = mergeNotifications(settled, found.filter(({ id }) => !knownIds.has(id)));
    if (JSON.stringify(merged) !== JSON.stringify(stored)) {
      await this.deps.db.saveDocument(DOCUMENT_KEY, merged);
      this.deps.onUpdated(merged);
    }
    onSaved();
    const fresh = merged.filter(({ id }) => !knownIds.has(id));
    if (this.catchUp) {
      fresh.forEach(({ id }) => this.catchUp!.add(id));
      return;
    }
    try {
      toDesktopNotifications(await this.wantedOnDesktop(fresh)).forEach((notification) => this.deps.show(notification));
    } catch (err: any) {
      console.error('[Notifications] Popup failed:', err.message);
    }
  }

  private async wantedOnDesktop(fresh: AppNotification[]): Promise<AppNotification[]> {
    if (fresh.length === 0) return [];
    const prefs = await this.deps.prefs.getPrefs();
    if (isQuietHour(prefs.quietHours, new Date().getHours())) return [];
    const snoozes = await this.deps.prefs.getSnoozes();
    return fresh.filter(
      ({ kind, ref, needsReply }) =>
        (prefs.desktopNotifications.includes(kind) || (needsReply && prefs.desktopNotifications.includes('needs_reply'))) &&
        !snoozes.some((snooze) => isSameItem(snooze, ref))
    );
  }
}
