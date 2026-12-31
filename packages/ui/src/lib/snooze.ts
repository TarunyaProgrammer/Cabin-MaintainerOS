import type { InboxItem, Snooze } from '@cabin/shared';
import { itemKey, needsMaintainer } from './inbox';

const MORNING = 9;
const LATER_HOURS = 3;

export interface SnoozePreset {
  id: 'later' | 'tomorrow' | 'next_week';
  label: string;
  until: Date;
}

export const snoozePresets = (now: number): SnoozePreset[] => {
  const today = new Date(now);
  const day = (add: number, hour: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + add, hour);
  const later = new Date(now + LATER_HOURS * 3_600_000);
  const toMonday = (8 - today.getDay()) % 7 || 7;
  const presets: SnoozePreset[] = [
    { id: 'tomorrow', label: 'Tomorrow', until: day(1, MORNING) },
    { id: 'next_week', label: 'Next week', until: day(toMonday, MORNING) },
  ];
  if (later.getDate() === today.getDate()) presets.unshift({ id: 'later', label: 'Later today', until: later });
  return presets;
};

/** A new commit ends the snooze early: the maintainer has not seen it. */
const isActive = (snooze: Snooze, item: Pick<InboxItem, 'headSha'>, now: number): boolean =>
  Date.parse(snooze.until) > now && (snooze.headSha === null || snooze.headSha === item.headSha);

export const splitSnoozed = (
  items: InboxItem[],
  snoozes: Snooze[],
  now: number
): { active: InboxItem[]; snoozed: { item: InboxItem; until: string }[] } => {
  const byKey = new Map(snoozes.map((snooze) => [itemKey(snooze), snooze]));
  const active: InboxItem[] = [];
  const snoozed: { item: InboxItem; until: string }[] = [];
  for (const item of items) {
    const snooze = byKey.get(itemKey(item));
    if (snooze && isActive(snooze, item, now)) snoozed.push({ item, until: snooze.until });
    else active.push(item);
  }
  snoozed.sort((a, b) => Date.parse(a.until) - Date.parse(b.until));
  return { active, snoozed };
};

const URGENCY = ['approve_ci', 'review', 'merge'];

/** What to do first: blocked contributors, then reviews, then merges; oldest first. */
export const orderByUrgency = (items: InboxItem[]): InboxItem[] =>
  items
    .filter((item) => needsMaintainer(item.nextAction))
    .sort(
      (a, b) =>
        URGENCY.indexOf(a.nextAction) - URGENCY.indexOf(b.nextAction) ||
        Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
        itemKey(a).localeCompare(itemKey(b))
    );

export const pickUpNext = (items: InboxItem[]): InboxItem | null => orderByUrgency(items)[0] ?? null;

export const formatUntil = (iso: string, now: number): string => {
  const until = new Date(iso);
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(until);
  if (until.toDateString() === new Date(now).toDateString()) return `today, ${time}`;
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).format(until);
  return `${day}, ${time}`;
};

/** Value for a datetime-local input, in local time. */
export const toLocalInput = (date: Date): string => {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
};
