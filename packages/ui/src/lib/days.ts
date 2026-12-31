const startOfDay = (time: number): number => new Date(time).setHours(0, 0, 0, 0);

const dayLabel = (day: number, now: number): string => {
  // Rounded, since a day with a clock change is not 24 hours long
  const ago = Math.round((startOfDay(now) - day) / 86_400_000);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  const sameYear = new Date(day).getFullYear() === new Date(now).getFullYear();
  return new Date(day).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
};

/** Groups by local calendar day, newest day first. Items keep their order inside a day. */
export const groupByDay = <T>(items: T[], timeOf: (item: T) => string, now: number): { label: string; items: T[] }[] => {
  const days = new Map<number, T[]>();
  for (const item of items) {
    const day = startOfDay(Date.parse(timeOf(item)));
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  return [...days].sort(([a], [b]) => b - a).map(([day, own]) => ({ label: dayLabel(day, now), items: own }));
};
