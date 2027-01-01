import { z } from 'zod';
import { fetchIssueTemplates, GitHubService } from '@cabin/github';
import { CliProvider, defuseMentions, PLAIN_LANGUAGE } from '@cabin/providers';
import { AiToolId, IssueDraft, IssueDraftSchema, IssueOptions, IssueSnapshot } from '@cabin/shared';
import { resolveAiTool } from './ai-tool';
import { SettingsService } from './settings-service';

const TIMEOUT_MS = 3 * 60 * 1000;
const MAX_TITLES = 300;
const MAX_SIMILAR = 5;

const AnswerSchema = IssueDraftSchema.extend({ similar: z.array(z.number().int().positive()).max(50) });

const strings = { type: 'array', items: { type: 'string' } };
const ANSWER_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    body: { type: 'string' },
    labels: strings,
    similar: { type: 'array', items: { type: 'integer' } },
  },
  required: ['title', 'body', 'labels', 'similar'],
  additionalProperties: false,
};

const TASK = `Turn the maintainer's rough note into a GitHub issue for their repository.
- Title: short and specific, under 80 characters, no prefix that the existing titles do not use.
- Body: GitHub Markdown, as short as the note allows. First what is wrong or wanted, then what "done" means as a list that can be checked. Say each thing once and do not praise the idea or explain why issues matter.
- If the repository has issue templates or forms, pick the one that fits and use its section headings; leave out sections that the note says nothing about. Without a template, use no headings.
- Do not invent facts, file names, versions, steps or numbers. When something important is missing, add a short "Open questions" list.
- Labels: only names from the list of existing labels, and only when they clearly fit.
- Similar: numbers of open issues from the list that seem to describe the same thing. Use an empty list when there are none.

${PLAIN_LANGUAGE} Headings from a template are the one exception.`;

const SHAPE = `{
  "title": "...",
  "body": "...",
  "labels": ["existing label"],
  "similar": [12]
}`;

export interface IssueDraftInput {
  owner: string;
  repo: string;
  note: string;
  tool?: AiToolId;
}

export interface IssueDraftResult {
  draft: IssueDraft;
  similar: { number: number; title: string }[];
}

export interface IssueDraftDependencies {
  settings: Pick<SettingsService, 'getAiSettings'>;
  getClient(): Promise<GitHubService['client']>;
  getOptions(owner: string, repo: string): Promise<IssueOptions>;
  /** The last known open issues. */
  getIssues(): Promise<IssueSnapshot>;
}

/** People the user names. Nobody else can be notified by a suggested text. */
const loginsIn = (text: string) => [...text.matchAll(/@([A-Za-z0-9][\w-]*)/g)].map(([, login]) => login);

const isSame = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Suggests an issue. It only reads: creating it is a separate decision by the user. */
export async function draftIssue(
  deps: IssueDraftDependencies,
  { owner, repo, note, tool: requested }: IssueDraftInput
): Promise<IssueDraftResult> {
  const { tool, executablePath } = await resolveAiTool(deps.settings, requested);

  const client = await deps.getClient();
  const [options, templates, snapshot] = await Promise.all([
    deps.getOptions(owner, repo),
    fetchIssueTemplates(client, { owner, repo }).catch((err) => {
      console.warn('[Issues] Drafting without templates:', err.message);
      return [];
    }),
    deps.getIssues(),
  ]);
  const issues = snapshot.items
    .filter((item) => isSame(item.owner, owner) && isSame(item.repo, repo))
    .slice(0, MAX_TITLES);

  const answer = await new CliProvider(tool, { timeoutMs: TIMEOUT_MS }).structured({
    noun: 'issue draft',
    executablePath,
    schema: AnswerSchema,
    jsonSchema: ANSWER_JSON_SCHEMA,
    prompt: {
      task: TASK,
      shape: SHAPE,
      request: { label: "Maintainer's note", text: note },
      untrusted: [
        { label: 'list of existing labels', content: options.labels.map(({ name }) => name).join('\n') },
        ...templates.map(({ name, text }) => ({ label: `issue template ${JSON.stringify(name)}`, content: text })),
        { label: 'list of open issues', content: issues.map((issue) => `#${issue.number} ${issue.title}`).join('\n') },
      ].filter(({ content }) => content),
    },
  });

  return {
    draft: {
      title: answer.title,
      body: defuseMentions(answer.body, loginsIn(note)),
      labels: options.labels.map(({ name }) => name).filter((name) => answer.labels.some((label) => isSame(label, name))),
    },
    similar: issues
      .filter(({ number }) => answer.similar.includes(number))
      .slice(0, MAX_SIMILAR)
      .map(({ number, title }) => ({ number, title })),
  };
}
