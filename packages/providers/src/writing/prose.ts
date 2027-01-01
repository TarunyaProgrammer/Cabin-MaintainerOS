export interface Segment {
  text: string;
  isCode: boolean;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ENCODED_AT = /&(?:#0*64|#x0*40|commat);?/gi;
const LOGIN = /(?<![\w@])@([A-Za-z0-9][\w-]*)((?:\/[\w.-]+)?)/g;

function splitInline(text: string): Segment[] {
  const segments: Segment[] = [];
  let plainFrom = 0;
  let at = 0;
  while (at < text.length) {
    if (text[at] === '\\') {
      at += 2;
      continue;
    }
    if (text[at] !== '`') {
      at++;
      continue;
    }
    const ticks = /^`+/.exec(text.slice(at))![0].length;
    const rest = text.slice(at + ticks);
    const paragraphEnd = rest.search(/\n[ \t]*\n/);
    const scope = paragraphEnd === -1 ? rest : rest.slice(0, paragraphEnd);
    const closing = [...scope.matchAll(/`+/g)].find((run) => run[0].length === ticks);
    if (!closing) {
      at += ticks;
      continue;
    }
    const end = at + ticks + closing.index + ticks;
    if (at > plainFrom) segments.push({ text: text.slice(plainFrom, at), isCode: false });
    segments.push({ text: text.slice(at, end), isCode: true });
    plainFrom = end;
    at = end;
  }
  if (plainFrom < text.length) segments.push({ text: text.slice(plainFrom), isCode: false });
  return segments;
}

/** Splits Markdown into prose and code as GitHub does. An unclosed backtick is prose. */
export function splitCode(markdown: string): Segment[] {
  const segments: Segment[] = [];
  let plain: string[] = [];
  let code: string[] = [];
  let fence: string | null = null;
  const flushPlain = () => {
    if (plain.length > 0) segments.push(...splitInline(plain.join('')));
    plain = [];
  };
  for (const line of markdown.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const marker = FENCE.exec(line)?.[1];
    if (fence) {
      code.push(line);
      if (marker?.startsWith(fence) && !line.trim().slice(marker.length)) {
        segments.push({ text: code.join(''), isCode: true });
        code = [];
        fence = null;
      }
    } else if (marker) {
      flushPlain();
      fence = marker;
      code.push(line);
    } else {
      plain.push(line);
    }
  }
  flushPlain();
  if (code.length > 0) segments.push({ text: code.join(''), isCode: true });
  return segments;
}

export const mapProse = (markdown: string, change: (prose: string) => string): string =>
  splitCode(markdown)
    .map(({ text, isCode }) => (isCode ? text : change(text)))
    .join('');

/** The text without its code. */
export const proseOf = (markdown: string): string =>
  splitCode(markdown)
    .map(({ text, isCode }) => (isCode ? ' ' : text))
    .join('');

export const isFenced = (code: string) => FENCE.test(code);

/** Exact logins that may be notified. Every other @name loses its effect, so foreign text cannot ping people. */
export function defuseMentions(markdown: string, allowed: string[], code = ''): string {
  return mapProse(markdown, (prose) =>
    prose.replace(ENCODED_AT, '').replace(LOGIN, (match, name: string, path: string) => {
      const login = path ? undefined : allowed.find((candidate) => candidate.toLowerCase() === name.toLowerCase());
      if (login) return `@${login}`;
      return path || code.includes(`@${name}`) ? `\`${match}\`` : name;
    })
  );
}
