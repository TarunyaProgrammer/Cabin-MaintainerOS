import type { Octokit } from 'octokit';
import type { RepoRef } from '@cabin/shared';
import { nodesOf } from './common';

const MAX_TEMPLATES = 5;
const MAX_TEMPLATE_CHARS = 10_000;

const FILE = '... on Blob { text }';
const TEMPLATES_QUERY = `
  query CabinIssueTemplates($owner: String!, $repo: String!) {
    repository(owner: $owner, name: $repo) {
      folder: object(expression: "HEAD:.github/ISSUE_TEMPLATE") {
        ... on Tree { entries { name object { ${FILE} } } }
      }
      hidden: object(expression: "HEAD:.github/ISSUE_TEMPLATE.md") { ${FILE} }
      root: object(expression: "HEAD:ISSUE_TEMPLATE.md") { ${FILE} }
    }
  }
`;

export interface IssueTemplate {
  name: string;
  text: string;
}

/** Issue forms and templates on the default branch, in one request. Empty when there are none. */
export async function fetchIssueTemplates(client: Octokit, { owner, repo }: RepoRef): Promise<IssueTemplate[]> {
  const { repository } = await client.graphql<any>(TEMPLATES_QUERY, { owner, repo });
  const files = [
    ...nodesOf({ nodes: repository?.folder?.entries })
      .filter(({ name }) => /\.(?:md|ya?ml)$/i.test(name) && !/^config\.ya?ml$/i.test(name))
      .map(({ name, object }) => ({ name, text: object?.text })),
    { name: 'ISSUE_TEMPLATE.md', text: repository?.hidden?.text ?? repository?.root?.text },
  ];
  return files
    .filter((file) => file.text)
    .slice(0, MAX_TEMPLATES)
    .map(({ name, text }) => ({ name, text: text.slice(0, MAX_TEMPLATE_CHARS) }));
}
