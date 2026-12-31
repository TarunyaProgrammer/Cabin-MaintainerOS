export const PLACEHOLDERS = ['author', 'number', 'title', 'repo', 'days'] as const;
export type TemplateValues = Record<(typeof PLACEHOLDERS)[number], string>;

const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const ZERO_WIDTH_SPACE = '\u200b';

/** Null when every placeholder is known. */
export function findTemplateError(body: string): string | null {
  for (const [match, name] of body.matchAll(PLACEHOLDER)) {
    if (!(PLACEHOLDERS as readonly string[]).includes(name.trim())) {
      return `Unknown placeholder ${match}. Use ${PLACEHOLDERS.map((p) => `{{${p}}}`).join(', ')}.`;
    }
  }
  return body.replace(PLACEHOLDER, '').includes('{{') ? 'A placeholder is not closed with }}.' : null;
}

/** One pass, so placeholders inside a value stay plain text. */
export function renderTemplate(body: string, values: TemplateValues): string {
  return body.replace(PLACEHOLDER, (match, name: string) => {
    const key = name.trim() as keyof TemplateValues;
    return PLACEHOLDERS.includes(key) ? values[key] : match;
  });
}

/**
 * Titles are written by strangers. A code span turns off Markdown, HTML and mentions; the
 * zero-width spaces do the same where a template puts the title inside an HTML block.
 */
export function quoteTitle(title: string): string {
  const text = title
    .replace(/[\u200b\u200c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ')
    .replace(/`/g, "'")
    .replace(/[@<]/g, (char) => char + ZERO_WIDTH_SPACE)
    .trim();
  return `\`${text || 'untitled'}\``;
}
