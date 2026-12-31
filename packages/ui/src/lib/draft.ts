import type { Finding, ReviewResult } from '@cabin/shared';

const stripSymbols = (text: string): string =>
  text.replace(
    /[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF]/g,
    ''
  );

const findingLine = (f: Finding): string =>
  `- **${f.file}${f.line ? `:${f.line}` : ''}**: ${stripSymbols(f.description)}\n`;

export const APPROVE_DRAFT = 'Looks good to me.';
export const REQUEST_CHANGES_DRAFT =
  'Thanks for the pull request. Some issues need to be resolved before it can be merged:\n\n';

/** Editable starting text for "Request changes". It is never submitted without the maintainer. */
export const buildReviewDraft = (result: ReviewResult): string => {
  let draft = `Thanks for the pull request. Here is a summary of the review:\n\n${stripSymbols(result.summary)}\n\n`;

  if (result.highSeverityFindings.length > 0) {
    draft += 'Major Changes Needed:\n';
    for (const f of result.highSeverityFindings) {
      draft += findingLine(f);
      if (f.suggestion) draft += `  Suggestion: \`${stripSymbols(f.suggestion)}\`\n`;
    }
    draft += '\n';
  }

  const minor = [...result.mediumSeverityFindings, ...result.lowSeverityFindings];
  if (minor.length > 0) {
    draft += 'Minor Changes / Suggestions:\n';
    for (const f of minor) draft += findingLine(f);
  }
  return draft;
};
