import type { Octokit } from 'octokit';
import type { WeeklyReport } from '@cabin/shared';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REPORT_DAYS = 92;
const PAGE_SIZE = 100;
const SEARCH_LIMIT = 1000; // GitHub returns no more results than this for one search
const COUNT_BATCH = 25;

const REPORT_QUERY = `
  query CabinReportSearch($searchQuery: String!, $first: Int!, $cursor: String) {
    search(query: $searchQuery, type: ISSUE, first: $first, after: $cursor) {
      issueCount
      pageInfo { hasNextPage endCursor }
      nodes {
        ... on PullRequest {
          number
          title
          url
          mergedAt
          author { __typename login }
          repository { name owner { login } }
        }
      }
    }
  }
`;

export interface WeeklyReportInput {
  /** First and last day, both included, as YYYY-MM-DD in local time. */
  from: string;
  to: string;
  repositories: string[];
}

type GraphqlClient = Pick<Octokit, 'graphql'>;

interface ReportPull {
  owner: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  mergedAt: string | null;
  author: string;
}

function startOfDay(day: string, offset = 0): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date + offset);
}

function getRange(from: string, to: string): string {
  const start = startOfDay(from);
  const days = Math.round((startOfDay(to).getTime() - start.getTime()) / DAY_MS) + 1;
  if (!(days >= 1)) throw new Error('The report must start before it ends.');
  if (days > MAX_REPORT_DAYS) throw new Error(`A report can cover at most ${MAX_REPORT_DAYS} days.`);
  const end = new Date(startOfDay(to, 1).getTime() - 1000);
  const format = (date: Date) => date.toISOString().replace('.000Z', 'Z');
  return `${format(start)}..${format(end)}`;
}

async function searchPulls(client: GraphqlClient, searchQuery: string): Promise<ReportPull[]> {
  const pulls = new Map<string, ReportPull>();
  let cursor: string | null = null;
  do {
    const { search }: any = await client.graphql(REPORT_QUERY, { searchQuery, first: PAGE_SIZE, cursor });
    if (search.issueCount > SEARCH_LIMIT) {
      throw new Error(`There are more than ${SEARCH_LIMIT} pull requests in this period. Choose a shorter one.`);
    }
    for (const node of search.nodes) {
      if (!node?.number || node.author?.__typename === 'Bot') continue;
      const owner = node.repository.owner.login;
      const repo = node.repository.name;
      pulls.set(`${owner}/${repo}#${node.number}`, {
        owner,
        repo,
        number: node.number,
        title: node.title,
        url: node.url,
        mergedAt: node.mergedAt,
        author: node.author?.login ?? 'ghost',
      });
    }
    cursor = search.pageInfo.hasNextPage ? search.pageInfo.endCursor : null;
  } while (cursor);
  return [...pulls.values()];
}

/** People whose first merged pull request to a repository is in the report. */
async function findNewContributors(
  client: GraphqlClient,
  merged: ReportPull[],
  viewer: string,
  rangeStart: string
): Promise<{ login: string; repository: string }[]> {
  const people = new Map<string, { login: string; repository: string }>();
  for (const { author, owner, repo } of merged) {
    if (author === 'ghost' || author.toLowerCase() === viewer.toLowerCase()) continue;
    people.set(`${author} ${owner}/${repo}`.toLowerCase(), { login: author, repository: `${owner}/${repo}` });
  }

  const candidates = [...people.values()];
  const newcomers: typeof candidates = [];
  for (let i = 0; i < candidates.length; i += COUNT_BATCH) {
    const batch = candidates.slice(i, i + COUNT_BATCH);
    const variables = Object.fromEntries(
      batch.map(({ login, repository }, n) => [
        `q${n}`,
        `is:pr is:merged repo:${repository} author:${login} merged:<${rangeStart}`,
      ])
    );
    const parameters = batch.map((_, n) => `$q${n}: String!`).join(', ');
    const fields = batch.map((_, n) => `p${n}: search(query: $q${n}, type: ISSUE, first: 1) { issueCount }`).join('\n');
    const counts: any = await client.graphql(`query CabinEarlierMerges(${parameters}) {\n${fields}\n}`, variables);
    newcomers.push(...batch.filter((_, n) => counts[`p${n}`].issueCount === 0));
  }
  return newcomers;
}

/** Plain text for use inside Markdown: no formatting, HTML, mentions or links. */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ')
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[\\`*_{}[\]<>|~$&]/g, '\\$&')
    .replace(/[@#]|:(?=\/\/)|\bwww(?=\.)|\bGH(?=-\d)/gi, '$&\u200b')
    .trim();
}

function buildMarkdown(
  report: Omit<WeeklyReport, 'markdown'>,
  urls: Map<string, string>,
  newcomers: { login: string; repository: string }[]
): string {
  const person = (login: string) => `[${escapeMarkdown(login)}](https://github.com/${encodeURIComponent(login)})`;
  const count = (n: number, noun: string) => `**${n}** ${noun}${n === 1 ? '' : 's'}`;
  const lines = [
    `# Pull requests from ${report.from} to ${report.to}`,
    '',
    `${count(report.merged.length, 'pull request')} merged, **${report.openedCount}** opened.`,
  ];

  if (newcomers.length > 0) {
    lines.push('', '## New contributors', '');
    lines.push(
      ...newcomers.map(
        ({ login, repository }) => `- ${person(login)} made their first contribution to ${escapeMarkdown(repository)}`
      )
    );
  }

  const byRepository = new Map<string, WeeklyReport['merged']>();
  for (const pull of report.merged) {
    const name = `${pull.ref.owner}/${pull.ref.repo}`;
    byRepository.set(name, [...(byRepository.get(name) ?? []), pull]);
  }
  if (byRepository.size > 0) lines.push('', '## Merged');
  for (const [name, pulls] of [...byRepository].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push('', `### ${escapeMarkdown(name)}`, '');
    for (const { ref, title, author } of pulls) {
      const by = author === 'ghost' ? 'a deleted account' : person(author);
      lines.push(`- ${escapeMarkdown(title)} ([#${ref.number}](${urls.get(`${name}#${ref.number}`)})) by ${by}`);
    }
  }

  if (report.contributors.length > 0) {
    lines.push('', '## People', '', '| Person | Merged | Opened |', '| --- | ---: | ---: |');
    lines.push(...report.contributors.map((c) => `| ${person(c.login)} | ${c.merged} | ${c.opened} |`));
  }
  return `${lines.join('\n')}\n`;
}

/** Pull requests merged and opened in repositories the user owns. Bots are left out. */
export async function createWeeklyReport(client: GraphqlClient, input: WeeklyReportInput): Promise<WeeklyReport> {
  const range = getRange(input.from, input.to);
  const { viewer } = await client.graphql<{ viewer: { login: string } }>('query CabinViewer { viewer { login } }');
  const foreign = input.repositories.find((name) => name.split('/')[0].toLowerCase() !== viewer.login.toLowerCase());
  if (foreign) throw new Error(`${foreign} does not belong to you. Reports cover your own repositories.`);

  const selected = new Set(input.repositories.map((name) => name.toLowerCase()));
  const isSelected = ({ owner, repo }: ReportPull) =>
    selected.size === 0 || selected.has(`${owner}/${repo}`.toLowerCase());
  const [merged, opened] = await Promise.all([
    searchPulls(client, `is:pr is:merged user:${viewer.login} merged:${range} sort:created-asc`),
    searchPulls(client, `is:pr user:${viewer.login} created:${range} sort:created-asc`),
  ]).then((results) => results.map((pulls) => pulls.filter(isSelected)));
  merged.sort((a, b) => a.mergedAt!.localeCompare(b.mergedAt!));

  const people = new Map<string, { login: string; merged: number; opened: number }>();
  const countFor = (login: string) => {
    if (!people.has(login)) people.set(login, { login, merged: 0, opened: 0 });
    return people.get(login)!;
  };
  for (const { author } of merged) if (author !== 'ghost') countFor(author).merged++;
  for (const { author } of opened) if (author !== 'ghost') countFor(author).opened++;

  const newcomers = await findNewContributors(client, merged, viewer.login, range.split('..')[0]);
  const report = {
    from: input.from,
    to: input.to,
    repositories: input.repositories,
    merged: merged.map(({ owner, repo, number, title, author, mergedAt }) => ({
      ref: { owner, repo, number },
      title,
      author,
      mergedAt: mergedAt!,
    })),
    openedCount: opened.length,
    newContributors: [...new Set(newcomers.map(({ login }) => login))],
    contributors: [...people.values()].sort(
      (a, b) => b.merged - a.merged || b.opened - a.opened || a.login.localeCompare(b.login)
    ),
  };
  const urls = new Map(merged.map((pull) => [`${pull.owner}/${pull.repo}#${pull.number}`, pull.url]));
  return { ...report, markdown: buildMarkdown(report, urls, newcomers) };
}
