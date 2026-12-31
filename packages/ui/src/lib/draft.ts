import type { Finding, ReviewResult } from '@cabin/shared';
import { finishedReviews, type AiRuns, type AiView } from './ai';
import { compareFindings, type ComparedFinding } from './compare';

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

export const SIGN_OFF_DRAFT =
  'Please sign off your commits using standard developer certificate of origin format (DCO).\n\nUse: `git commit -s --amend` to sign your commits.';
export const conflictsDraft = (targetBranch: string): string =>
  `This branch has merge conflicts. Please rebase onto the latest ${targetBranch} branch and push.`;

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

/** Draft from the findings that two or more tools reported. Empty when there are none. */
export const buildAgreedDraft = (findings: ComparedFinding[]): string => {
  const agreed = findings.filter((f) => f.agreed);
  if (agreed.length === 0) return '';
  const items = agreed.map(({ severity, reports }) =>
    findingLine((reports.find(({ finding }) => finding.severity === severity) ?? reports[0]).finding)
  );
  return `Thanks for the pull request. Please look at these points:\n\n${items.join('')}`;
};

export const buildDraftForView = (view: AiView | null, runs: AiRuns): string => {
  if (!view) return '';
  if (view === 'compare') return buildAgreedDraft(compareFindings(finishedReviews(runs)));
  const result = runs[view]?.reviewed?.result;
  return result ? buildReviewDraft(result) : '';
};
