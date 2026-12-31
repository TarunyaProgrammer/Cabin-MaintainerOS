import type { AiToolId, Finding } from '@cabin/shared';
import type { ToolReview } from './ai';

/** Tools often disagree by a few lines about where the same problem is. */
export const NEARBY_LINES = 3;

export interface FindingReport {
  tool: AiToolId;
  finding: Finding;
}

export interface ComparedFinding {
  file: string;
  /** Lowest reported line, or null when no line was given. */
  line: number | null;
  severity: Finding['severity'];
  /** Reported at the same place by two or more tools. The descriptions may still differ. */
  agreed: boolean;
  /** At most one per tool. */
  reports: FindingReport[];
}

const SEVERITY_ORDER: Finding['severity'][] = ['high', 'medium', 'low'];

export const allFindings = ({ result }: Pick<ToolReview, 'result'>): Finding[] => [
  ...result.highSeverityFindings,
  ...result.mediumSeverityFindings,
  ...result.lowSeverityFindings,
];

const normalizeFile = (file: string): string => file.trim().replace(/^(\.\/|[ab]\/)/, '');

const lines = (reports: FindingReport[]): number[] => reports.flatMap(({ finding }) => finding.line ?? []);

const canMerge = (a: FindingReport[], b: FindingReport[]): boolean => {
  if (a.some((x) => b.some((y) => x.tool === y.tool))) return false;
  const all = lines([...a, ...b]);
  return Math.max(...all) - Math.min(...all) <= NEARBY_LINES;
};

/** Pairs up findings of one file, closest lines first. */
const groupByLine = (reports: FindingReport[]): FindingReport[][] => {
  const groups = new Map(reports.map((report) => [report, [report]]));
  const pairs = reports
    .flatMap((a, i) => reports.slice(i + 1).map((b) => ({ a, b, distance: Math.abs(a.finding.line! - b.finding.line!) })))
    .filter(({ a, b, distance }) => a.tool !== b.tool && distance <= NEARBY_LINES)
    .sort((x, y) => x.distance - y.distance);

  for (const { a, b } of pairs) {
    const [groupA, groupB] = [groups.get(a)!, groups.get(b)!];
    if (groupA === groupB || !canMerge(groupA, groupB)) continue;
    const merged = [...groupA, ...groupB];
    merged.forEach((report) => groups.set(report, merged));
  }
  return [...new Set(groups.values())];
};

/** Findings of several tools, matched by file and nearby line. Findings without a line never match. */
export const compareFindings = (reviews: ToolReview[]): ComparedFinding[] => {
  const byFile = new Map<string, FindingReport[]>();
  for (const review of reviews) {
    for (const finding of allFindings(review)) {
      const file = normalizeFile(finding.file);
      byFile.set(file, [...(byFile.get(file) ?? []), { tool: review.tool, finding }]);
    }
  }

  return [...byFile.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([file, reports]) => {
      const located = reports.filter(({ finding }) => finding.line !== undefined);
      const unlocated = reports.filter(({ finding }) => finding.line === undefined);
      return [...groupByLine(located), ...unlocated.map((report) => [report])]
        .map((group): ComparedFinding => ({
          file,
          line: lines(group).length > 0 ? Math.min(...lines(group)) : null,
          severity: SEVERITY_ORDER.find((level) => group.some(({ finding }) => finding.severity === level))!,
          agreed: group.length > 1,
          reports: group,
        }))
        .sort((a, b) => (a.line ?? Infinity) - (b.line ?? Infinity) || 0);
    });
};
