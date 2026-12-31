import type { PullHistoryItem } from '@cabin/shared';
import type { Period } from './period';

export type PullState = 'open' | 'merged' | 'closed';

export const pullState = (pull: Pick<PullHistoryItem, 'closedAt' | 'mergedAt'>): PullState =>
  pull.mergedAt ? 'merged' : pull.closedAt ? 'closed' : 'open';

const HOUR = 3_600_000;

export const duration = (ms: number): string => {
  const unit = (value: number, name: string) => `${value} ${name}${value === 1 ? '' : 's'}`;
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  if (ms < 24 * HOUR) return unit(Math.floor(ms / HOUR), 'hour');
  return unit(Math.floor(ms / (24 * HOUR)), 'day');
};

const span = (pull: PullHistoryItem, now: number): { from: number; to: number } => {
  const from = Date.parse(pull.createdAt);
  const closed = pull.mergedAt ?? pull.closedAt;
  return { from, to: Math.max(from, closed ? Date.parse(closed) : now) };
};

/** For capsules that are too narrow for the full label: "3 d". */
export const shortDuration = (ms: number): string => {
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  return ms < 24 * HOUR ? `${Math.floor(ms / HOUR)} h` : `${Math.floor(ms / (24 * HOUR))} d`;
};

export const pullLabel = (pull: PullHistoryItem, now: number): string => {
  const { from, to } = span(pull, now);
  const state = pullState(pull);
  const time = duration(to - from);
  return state === 'open' ? `open ${time}` : state === 'merged' ? `merged in ${time}` : `closed in ${time}`;
};

export const pullsInPeriod = (pulls: PullHistoryItem[], period: Pick<Period, 'start' | 'end'>, now: number) =>
  pulls.filter((pull) => {
    const { from, to } = span(pull, now);
    return from < period.end && to >= period.start && from <= now;
  });

/**
 * First free lane for every interval, in the given order: earlier entries get the upper lanes.
 * Intervals in one lane are at least `gap` apart.
 */
export const packLanes = (intervals: { left: number; right: number }[], gap = 0): number[] => {
  const lanes: { left: number; right: number }[][] = [];
  return intervals.map((interval) => {
    let lane = lanes.findIndex((taken) =>
      taken.every((other) => interval.left >= other.right + gap || interval.right + gap <= other.left)
    );
    if (lane < 0) lane = lanes.push([]) - 1;
    lanes[lane].push(interval);
    return lane;
  });
};

export interface Capsule {
  pull: PullHistoryItem;
  state: PullState;
  label: string;
  left: number;
  width: number;
  lane: number;
  labelSide: 'inside' | 'left' | 'right' | 'none';
  /** Opened before the visible period. */
  startsEarlier: boolean;
}

export const CAPSULE_HEIGHT = 28;
export const LANE_HEIGHT = 34;
const CAPSULE_GAP = 6;
const CHARACTER_WIDTH = 6;
const INSIDE_SPACE = CAPSULE_HEIGHT + 14;
const MAX_OUTSIDE_LABELS = 5;

/** Places the pull requests of one repository on a plot that is `width` pixels wide. */
export const layoutCapsules = (pulls: PullHistoryItem[], period: Period, width: number, now: number): Capsule[] => {
  if (width <= 0) return [];
  const scale = width / (period.end - period.start);
  const visible = pullsInPeriod(pulls, period, now);

  const placed = visible.map((pull) => {
    const { from, to } = span(pull, now);
    const x1 = (Math.max(from, period.start) - period.start) * scale;
    const x2 = (Math.min(to, period.end) - period.start) * scale;
    const capsuleWidth = Math.min(width, Math.max(x2 - x1, CAPSULE_HEIGHT));
    const left = Math.max(0, Math.min(x1, width - capsuleWidth));
    const full = pullLabel(pull, now);
    const short = shortDuration(to - from);
    const outside = full.length * CHARACTER_WIDTH + 10;
    let label = full;
    let labelSide: Capsule['labelSide'] = 'none';
    if (capsuleWidth >= full.length * CHARACTER_WIDTH + INSIDE_SPACE) labelSide = 'inside';
    else if (capsuleWidth >= short.length * CHARACTER_WIDTH + INSIDE_SPACE) {
      labelSide = 'inside';
      label = short;
    } else if (visible.length <= MAX_OUTSIDE_LABELS) {
      if (left + capsuleWidth + outside <= width) labelSide = 'right';
      else if (left - outside >= 0) labelSide = 'left';
    }
    return {
      pull,
      state: pullState(pull),
      label,
      left,
      width: capsuleWidth,
      labelSide,
      startsEarlier: from < period.start,
      extent: {
        left: labelSide === 'left' ? left - outside : left,
        right: left + capsuleWidth + (labelSide === 'right' ? outside : 0),
      },
    };
  });

  // Open pull requests first, so that a cap on the lanes never hides them behind finished ones.
  placed.sort((a, b) => Number(b.state === 'open') - Number(a.state === 'open') || a.left - b.left);
  const lanes = packLanes(placed.map((capsule) => capsule.extent), CAPSULE_GAP);
  return placed.map(({ extent: _extent, ...capsule }, index) => ({ ...capsule, lane: lanes[index] }));
};

/**
 * Splits the lanes that fit on screen between the rows: one for each, then one more at a time
 * from the top for those that need it.
 */
export const shareLanes = (needed: number[], total: number): number[] => {
  const shares = needed.map((need) => Math.min(need, 1));
  let left = total - shares.reduce((sum, share) => sum + share, 0);
  while (left > 0) {
    const before = left;
    needed.forEach((need, i) => {
      if (left > 0 && shares[i] < need) {
        shares[i] += 1;
        left -= 1;
      }
    });
    if (left === before) break;
  }
  return shares;
};
