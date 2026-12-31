import { describe, expect, it, vi } from 'vitest';
import { createWeeklyReport, escapeMarkdown } from '../src/weekly-report';

const pull = (number: number, login: string | null, overrides: object = {}) => ({
  number,
  title: `PR ${number}`,
  url: `https://github.com/me/app/pull/${number}`,
  mergedAt: `2026-06-0${number}T10:00:00Z`,
  author: login && { __typename: login === 'renovate' ? 'Bot' : 'User', login },
  repository: { name: 'app', owner: { login: 'me' } },
  ...overrides,
});

function clientWith(merged: any[], opened: any[], earlierMerges: Record<string, number> = {}, issueCount?: number) {
  const queries: string[] = [];
  const graphql = vi.fn(async (query: string, variables: any = {}) => {
    if (query.includes('CabinViewer')) return { viewer: { login: 'me' } };
    if (query.includes('CabinEarlierMerges')) {
      const counts = Object.values<string>(variables).map((q) => earlierMerges[/author:(\S+)/.exec(q)![1]] ?? 0);
      return Object.fromEntries(counts.map((count, i) => [`p${i}`, { issueCount: count }]));
    }
    queries.push(variables.searchQuery);
    const nodes = variables.searchQuery.includes('is:merged') ? merged : opened;
    const start = Number(variables.cursor ?? 0);
    return {
      search: {
        issueCount: issueCount ?? nodes.length,
        pageInfo: { hasNextPage: start + 1 < nodes.length, endCursor: String(start + 1) },
        nodes: nodes.slice(start, start + 1),
      },
    };
  });
  return { client: { graphql } as any, queries };
}
const week = { from: '2026-06-01', to: '2026-06-07', repositories: [] as string[] };

describe('createWeeklyReport', () => {
  it('counts people, finds newcomers and leaves bots out', async () => {
    const merged = [pull(2, 'bob'), pull(1, 'ana'), pull(3, 'renovate'), pull(4, 'me'), pull(5, null)];
    const { client, queries } = clientWith(merged, [pull(6, 'ana'), pull(7, 'renovate')], { bob: 3 });
    const report = await createWeeklyReport(client, week);
    expect(report.merged.map((p) => p.ref.number)).toEqual([1, 2, 4, 5]);
    expect(report.openedCount).toBe(1);
    expect(report.newContributors).toEqual(['ana']);
    expect(report.contributors[0]).toEqual({ login: 'ana', merged: 1, opened: 1 });
    expect(report.contributors.map((c) => c.login)).toEqual(['ana', 'bob', 'me']);
    expect(report.markdown).toContain('| [ana](https://github.com/ana) | 1 | 1 |');
    expect(queries[0]).toMatch(/user:me merged:\S+\.\.\S+Z/);
  });

  it('filters by repository, and only accepts owned ones', async () => {
    const other = pull(2, 'bob', { repository: { name: 'other', owner: { login: 'me' } } });
    const { client } = clientWith([pull(1, 'ana'), other], []);
    expect((await createWeeklyReport(client, { ...week, repositories: ['ME/other'] })).merged).toHaveLength(1);
    await expect(createWeeklyReport(client, { ...week, repositories: ['x/y'] })).rejects.toThrow('does not belong');
  });

  it('refuses bad ranges and incomplete results', async () => {
    const { client } = clientWith([], [], {}, 1001);
    await expect(createWeeklyReport(client, { ...week, to: '2026-05-01' })).rejects.toThrow('start before');
    await expect(createWeeklyReport(client, { ...week, to: '2026-09-01' })).rejects.toThrow('92 days');
    await expect(createWeeklyReport(client, week)).rejects.toThrow('shorter');
  });

  it('escapes titles', async () => {
    const title = 'a](https://evil.test) @team\n# x <img src=x> | #12 `c`';
    const { client } = clientWith([pull(1, 'ana', { title })], []);
    const { markdown } = await createWeeklyReport(client, week);
    const line = markdown.split('\n').find((l) => l.startsWith('- a'))!;
    expect(line).toContain('a\\]');
    expect(line).toContain('\\<img src=x\\>');
    expect(line).not.toMatch(/@team|#12|https:\/\/evil/);
    expect(escapeMarkdown('a_b')).toBe('a\\_b');
  });
});
