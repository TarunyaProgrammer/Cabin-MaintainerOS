import { ReviewResult, ReviewResultSchema } from '@cabin/shared';

const MAX_JSON_CANDIDATES = 200;
const EXCERPT_CHARS = 300;

const text = { type: 'string' };
const listOf = (items: object) => ({ type: 'array', items });
// Every property is required, as strict structured output demands, so optional ones may be null.
const strictObject = (properties: Record<string, object>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const findings = (severity: string) =>
  listOf(
    strictObject({
      file: text,
      line: { type: ['integer', 'null'] },
      description: text,
      severity: { type: 'string', enum: [severity] },
      suggestion: { type: ['string', 'null'] },
    })
  );

/** JSON Schema of a review, for tools that can enforce one. Answers are still validated by parseReview. */
export const REVIEW_JSON_SCHEMA = strictObject({
  summary: text,
  overallRisk: { type: 'string', enum: ReviewResultSchema.shape.overallRisk.options },
  confidence: { type: 'number' },
  highSeverityFindings: findings('high'),
  mediumSeverityFindings: findings('medium'),
  lowSeverityFindings: findings('low'),
  filesMentioned: listOf(text),
  suggestions: listOf(text),
  estimatedApprovalRecommendation: {
    type: 'string',
    enum: ReviewResultSchema.shape.estimatedApprovalRecommendation.options,
  },
});

const compact = (value: string) => value.trim().replace(/\s+/g, ' ');

export function excerpt(output: string): string {
  const line = compact(output);
  if (!line) return 'It produced no output.';
  return `Output: ${line.length > EXCERPT_CHARS ? `${line.slice(0, EXCERPT_CHARS)}...` : line}`;
}

/** Like excerpt, but keeps the end, where errors are reported. */
export function excerptEnd(output: string): string {
  const line = compact(output);
  return line.length > EXCERPT_CHARS ? `Output: ...${line.slice(-EXCERPT_CHARS)}` : excerpt(line);
}

export function parseReview(label: string, output: string): ReviewResult {
  const candidates = extractJsonObjects(output);
  if (candidates.length === 0) {
    throw new Error(`${label} did not return a JSON review. ${excerpt(output)}`);
  }

  const valid = new Map<string, ReviewResult>();
  let problem = '';
  for (const candidate of candidates) {
    const parsed = ReviewResultSchema.omit({ tool: true }).safeParse(candidate);
    if (!parsed.success) {
      problem = parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`).slice(0, 3).join('; ');
    } else if (parsed.data.confidence < 0 || parsed.data.confidence > 100) {
      problem = 'confidence: must be between 0 and 100';
    } else {
      valid.set(JSON.stringify(parsed.data), parsed.data);
    }
  }

  // One of several reviews may be quoted from the diff, so picking one would let its author choose the verdict.
  if (valid.size > 1) {
    throw new Error(`${label} returned several conflicting reviews. ${excerpt(output)}`);
  }
  const [result] = valid.values();
  if (!result) {
    throw new Error(`${label} returned an invalid review (${problem}). ${excerpt(output)}`);
  }
  return result;
}

const dropNulls = (_key: string, value: unknown) => (value === null ? undefined : value);

function extractJsonObjects(text: string): unknown[] {
  const found: unknown[] = [];
  let start = text.indexOf('{');
  for (let tries = 0; start !== -1 && tries < MAX_JSON_CANDIDATES; tries++) {
    let next = start + 1;
    const end = findObjectEnd(text, start);
    if (end !== -1) {
      try {
        found.push(JSON.parse(text.slice(start, end), dropNulls));
        next = end;
      } catch {
        // Braces in prose; continue with the next one.
      }
    }
    start = text.indexOf('{', next);
  }
  return found;
}

function findObjectEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (char === '\\') i++;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth++;
    } else if (char === '}' && --depth === 0) {
      return i + 1;
    }
  }
  return -1;
}
