export const PERIOD_KINDS = ['day', 'week', 'month', 'year'] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];

export interface Period {
  kind: PeriodKind;
  start: number;
  end: number;
  ticks: { at: number; label: string }[];
}

export const parsePeriodKind = (value: unknown): PeriodKind | null =>
  PERIOD_KINDS.find((kind) => kind === value) ?? null;

const DAYS: Record<Exclude<PeriodKind, 'year'>, number> = { day: 1, week: 7, month: 30 };

// Calendar arithmetic instead of adding milliseconds, so days with a clock change stay correct.
const startOfDay = (time: number, addDays = 0): number => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + addDays).getTime();
};

const startOfMonth = (time: number, addMonths = 0): number => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth() + addMonths, 1).getTime();
};

const format = (time: number, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat('en-US', options).format(time);

/** The latest period ends with today; each step of `offset` goes one whole period back. */
export const getPeriod = (kind: PeriodKind, offset: number, now: number): Period => {
  if (kind === 'year') {
    const first = startOfMonth(now, -11 - 12 * offset);
    return {
      kind,
      start: first,
      end: startOfMonth(first, 12),
      ticks: Array.from({ length: 12 }, (_, i) => {
        const at = startOfMonth(first, i);
        return { at, label: format(at, { month: 'short' }) };
      }),
    };
  }

  const days = DAYS[kind];
  const start = startOfDay(now, 1 - days * (offset + 1));
  const end = startOfDay(start, days);
  if (kind === 'day') {
    const day = new Date(start);
    return {
      kind,
      start,
      end,
      ticks: Array.from({ length: 8 }, (_, i) => {
        const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), i * 3).getTime();
        return { at, label: format(at, { hour: 'numeric' }) };
      }),
    };
  }
  const step = kind === 'week' ? 1 : 5;
  return {
    kind,
    start,
    end,
    ticks: Array.from({ length: days / step }, (_, i) => {
      const at = startOfDay(start, i * step);
      const label = format(at, kind === 'week' ? { weekday: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' });
      return { at, label: kind === 'week' ? label.split(' ').reverse().join(' ') : label };
    }),
  };
};

export const periodLabel = ({ kind, start, end }: Period): string => {
  if (kind === 'day') return format(start, { month: 'long', day: 'numeric', year: 'numeric' });
  if (kind === 'year') {
    return `${format(start, { month: 'short', year: 'numeric' })} to ${format(end - 1, { month: 'short', year: 'numeric' })}`;
  }
  return `${format(start, { month: 'short', day: 'numeric' })} to ${format(end - 1, { month: 'short', day: 'numeric', year: 'numeric' })}`;
};

const PREVIOUS_NAMES: Record<PeriodKind, string> = {
  day: 'the day before',
  week: 'the 7 days before',
  month: 'the 30 days before',
  year: 'the 12 months before',
};

export const previousName = (kind: PeriodKind): string => PREVIOUS_NAMES[kind];

const ENOUGH_ENTRIES = 3;

/** The shortest period that already shows something, for a dashboard without a saved choice. */
export const suggestPeriodKind = (openedAt: number[], now: number): PeriodKind =>
  PERIOD_KINDS.find((kind) => {
    const { start } = getPeriod(kind, 0, now);
    return openedAt.filter((time) => time >= start).length >= ENOUGH_ENTRIES;
  }) ?? 'month';
