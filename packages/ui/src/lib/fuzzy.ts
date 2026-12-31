const WORD_BREAK = /[\s/_\-.#@:]/;

/** Higher is better; null without a match. The letters may be apart, but have to be in order. */
export const fuzzyScore = (query: string, text: string): number | null => {
  const needle = query.trim().toLowerCase();
  if (!needle) return 0;
  const haystack = text.toLowerCase();

  const at = haystack.indexOf(needle);
  if (at >= 0) {
    const wordStart = at === 0 || WORD_BREAK.test(haystack[at - 1]);
    return 1000 + (wordStart ? 200 : 0) - at - haystack.length / 100;
  }

  let score = 0;
  let from = 0;
  let previous = -2;
  for (const char of needle.replace(/\s+/g, '')) {
    const index = haystack.indexOf(char, from);
    if (index < 0) return null;
    if (index === previous + 1) score += 8;
    else if (index === 0 || WORD_BREAK.test(haystack[index - 1])) score += 6;
    else score -= Math.min(index - previous, 10) / 4;
    previous = index;
    from = index + 1;
  }
  const total = score - haystack.length / 100;
  // Letters scattered over a long title are a coincidence, not a match.
  return total > 0 ? total : null;
};

/** Best matches first. Without a query: recently used entries first, then the given order. */
export const fuzzyRank = <T>(
  entries: T[],
  query: string,
  key: (entry: T) => { id: string; text: string },
  recent: readonly string[] = []
): T[] => {
  const recency = (entry: T) => {
    const index = recent.indexOf(key(entry).id);
    return index < 0 ? recent.length : index;
  };
  return entries
    .map((entry, index) => ({ entry, index, score: fuzzyScore(query, key(entry).text) }))
    .filter((match): match is typeof match & { score: number } => match.score !== null)
    .sort((a, b) => b.score - a.score || recency(a.entry) - recency(b.entry) || a.index - b.index)
    .map((match) => match.entry);
};
