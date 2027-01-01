import type { AiToolId, Finding, InlineComment, ReviewResult } from '@cabin/shared';
import { finishedReviews, TOOL_IDS, type AiRuns, type AiView } from './ai';
import { allFindings, compareFindings, type ComparedFinding } from './compare';
import { addressed, mention, saysSomething } from './draft';

export type Decision = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';

// Repeats the limit of @cabin/shared, because the UI imports only types from that package.
export const MAX_INLINE_COMMENTS = 30;

/** Findings of older reviews have no comment that could be posted as it is. */
const isWritten = (finding: Finding): boolean => Boolean(finding.comment?.trim());

/** What the comments of a decision are made from. */
export interface CommentSource {
  /** Written for each decision. Null for older reviews and for a comparison. */
  comments: ReviewResult['comments'] | null;
  findings: Finding[];
  /** The commit that the lines belong to. */
  headSha: string | null;
  outdated: boolean;
}

/** The report of a group that is best to post: the most serious one with a written comment. */
const bestReport = ({ reports, severity }: ComparedFinding): Finding => {
  const findings = reports.map(({ finding }) => finding);
  const written = findings.filter(isWritten);
  const candidates = written.length > 0 ? written : findings;
  return candidates.find((finding) => finding.severity === severity) ?? candidates[0];
};

/** A comparison only offers what two or more tools reported. */
export const commentSource = (view: AiView | null, runs: AiRuns): CommentSource | null => {
  if (!view) return null;
  if (view !== 'compare') {
    const reviewed = runs[view]?.reviewed;
    if (!reviewed?.result) return null;
    const { result, headSha, outdated } = reviewed;
    return { comments: result.comments ?? null, findings: allFindings({ result }), headSha, outdated };
  }
  const reviewed = TOOL_IDS.flatMap((tool) => runs[tool]?.reviewed ?? []);
  // Lines of different commits do not fit together. The outdated one makes GitHub's side refuse them.
  const oldest = reviewed.find((job) => job.outdated) ?? reviewed[0];
  return {
    comments: null,
    findings: compareFindings(finishedReviews(runs))
      .filter((finding) => finding.agreed)
      .map(bestReport),
    headSha: oldest?.headSha ?? null,
    outdated: reviewed.some((job) => job.outdated),
  };
};

/** One finding that can be posted. */
export interface Point {
  id: string;
  file: string;
  line: number | null;
  quote: string | null;
  text: string;
  severity: Finding['severity'];
  /** False when GitHub does not accept a comment on this line, so it goes into the main comment. */
  onLine: boolean;
}

export const pointsOf = (source: CommentSource | null): Point[] => {
  const seen = new Map<string, number>();
  return (source?.findings ?? []).filter(isWritten).map((finding) => {
    const place = `${finding.file}:${finding.line ?? ''}:${finding.description}`;
    const repeat = seen.get(place) ?? 0;
    seen.set(place, repeat + 1);
    return {
      id: `${place}#${repeat}`,
      file: finding.file,
      line: finding.line ?? null,
      quote: finding.quote ?? null,
      text: finding.comment!.trim(),
      severity: finding.severity,
      onLine: finding.inDiff === true && finding.line !== undefined && source!.headSha !== null,
    };
  });
};

/** What the user changed. Everything else follows from the review, so it stays correct when the review changes. */
export interface CommentEdits {
  /** Null while the suggested text is untouched. */
  body: string | null;
  texts: Record<string, string>;
  selected: Record<string, boolean>;
}

export const NO_EDITS: CommentEdits = { body: null, texts: {}, selected: {} };

export const isSelected = (point: Point, edits: CommentEdits): boolean => edits.selected[point.id] ?? point.severity !== 'low';

export const pointText = (point: Point, edits: CommentEdits): string => edits.texts[point.id] ?? point.text;

/** The selected points with the user's wording. Emptied ones are left out. */
export const chosenPoints = (points: Point[], edits: CommentEdits): Point[] =>
  points
    .filter((point) => isSelected(point, edits))
    .map((point) => ({ ...point, text: pointText(point, edits).trim() }))
    .filter((point) => point.text !== '');

const firstSentence = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  const [sentence] = /^.*?[.!?](?=\s+[A-Z`"]|$)/.exec(line) ?? [line];
  return sentence.replace(/[.!?]?$/, (end) => end || '.');
};

const place = (file: string, line?: number | null): string => `\`${file}${line ? `:${line}` : ''}\``;

const MAX_WOVEN = 2;

/** Findings of older reviews that only fit into the text, the serious ones. */
export const unwritten = (source: CommentSource | null): Finding[] =>
  (source?.findings ?? []).filter((finding) => !isWritten(finding) && finding.severity !== 'low');

/** How many of them the suggested text leaves out. */
export const leftOut = (source: CommentSource | null): number =>
  source?.comments ? 0 : Math.max(0, unwritten(source).length - MAX_WOVEN);

/** The text the dialog starts with. */
export const suggestedBody = (
  decision: Decision,
  author: string,
  source: CommentSource | null,
  chosen: Point[]
): string => {
  const written = source?.comments?.[decision.toLowerCase() as keyof NonNullable<ReviewResult['comments']>];
  if (written?.trim()) return written.trim();

  const pointer = chosen.length > 0;
  if (decision === 'APPROVE') {
    return addressed(author, `looks good, thanks.${pointer ? ' I left a few notes.' : ''}`);
  }
  const woven = unwritten(source)
    .slice(0, MAX_WOVEN)
    .map((finding) => `in ${place(finding.file, finding.line)}: ${firstSentence(finding.description)}`);
  if (woven.length > 0) {
    const [first, ...rest] = woven;
    return addressed(author, [first, ...rest.map((text) => `Also ${text}`)].join(' '));
  }
  if (!pointer) return mention(author);
  return addressed(author, decision === 'COMMENT' ? 'I left a few notes.' : 'this needs some changes before I can merge it, see my comments.');
};

// The next two mirror packages/github/src/submit-review.ts, so the preview shows what will be posted.
const SUGGESTION_BLOCK = /\n*^(`{3,})suggestion\b[^\n]*\n[\s\S]*?^\1`*[ \t]*$/gm;

const asList = (points: Point[]): string =>
  points.map((point) => `- ${place(point.file, point.line)}: ${point.text.replace(SUGGESTION_BLOCK, '').trim()}`).join('\n');

/** The main comment as GitHub will show it. */
export const fullBody = (body: string, chosen: Point[]): string => {
  const moved = chosen.filter((point) => !point.onLine);
  return [
    body.trim(),
    asList(moved.filter((point) => point.line === null)),
    asList(moved.filter((point) => point.line !== null)),
  ]
    .filter(Boolean)
    .join('\n\n');
};

export interface Submission {
  comment: string;
  inline?: { comments: InlineComment[]; headSha: string };
}

/**
 * Points with a line all go to the main process, which moves those outside the diff into the text.
 * Points without a line can only be part of the text.
 */
export const toSubmission = (body: string, chosen: Point[], headSha: string | null): Submission => {
  const located = headSha ? chosen.filter((point) => point.line !== null) : [];
  const comment = fullBody(
    body,
    chosen.filter((point) => !located.includes(point)).map((point) => ({ ...point, onLine: false }))
  );
  if (!headSha || located.length === 0) return { comment };
  return {
    comment,
    inline: { comments: located.map(({ file, line, text }) => ({ path: file, line: line!, body: text })), headSha },
  };
};

/** Why this cannot be sent yet, or null. An approval needs no words. */
export const submitProblem = (decision: Decision, body: string, chosen: Point[]): string | null => {
  if (chosen.filter((point) => point.line !== null).length > MAX_INLINE_COMMENTS) {
    return `Choose at most ${MAX_INLINE_COMMENTS} comments.`;
  }
  if (decision !== 'APPROVE' && !saysSomething(body) && chosen.length === 0) return 'Write what you want to say.';
  return null;
};

/** The tool that writes for the user on this page. */
export const writingTool = (view: AiView | null): AiToolId | undefined => (view && view !== 'compare' ? view : undefined);

export const isOutdatedError = (message: string): boolean => /new(er)? commit|commits? (arrived|changed|since)|head (sha|commit)/i.test(message);
