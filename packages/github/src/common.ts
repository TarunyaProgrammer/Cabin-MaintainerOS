import type { Octokit } from 'octokit';
import { CheckStatus } from '@cabin/shared';

// Most severe first: the overall status is the worst one seen
const CI_SEVERITY: CheckStatus[] = ['failed', 'pending', 'unknown', 'passed'];

export const ACTOR_FIELDS = '__typename login avatarUrl';

/** Removes the given token, and anything shaped like a GitHub token, from text. */
export function redactSecrets(text: string, token: string = ''): string {
  const withoutToken = token ? text.split(token).join('[REDACTED]') : text;
  return withoutToken.replace(/\b(gh[a-z]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)/g, '[REDACTED]');
}

function mapCommitState(state?: string | null): CheckStatus {
  switch (state) {
    case 'SUCCESS':
      return 'passed';
    case 'FAILURE':
    case 'ERROR':
      return 'failed';
    case 'PENDING':
    case 'EXPECTED':
      return 'pending';
    default:
      return 'unknown';
  }
}

function mapCheckRun(status?: string, conclusion?: string | null): CheckStatus {
  if (status !== 'COMPLETED') return 'pending';
  switch (conclusion) {
    case 'SUCCESS':
    case 'NEUTRAL':
    case 'SKIPPED':
      return 'passed';
    case 'FAILURE':
    case 'TIMED_OUT':
    case 'CANCELLED':
    case 'STARTUP_FAILURE':
      return 'failed';
    case 'ACTION_REQUIRED':
    case 'STALE':
      return 'pending';
    default:
      return 'unknown';
  }
}

/**
 * Follows the same rules as CIWorker in packages/workers. GitHub's own rollup state is only a
 * fallback, because it does not tell a check that waits for approval from a failed one.
 */
export function mapCiStatus(rollup: any): CheckStatus {
  if (!rollup) return 'unknown';
  const statuses = nodesOf(rollup.contexts).map((context) =>
    context.__typename === 'CheckRun' ? mapCheckRun(context.status, context.conclusion) : mapCommitState(context.state)
  );
  if (statuses.length === 0 || rollup.contexts.pageInfo?.hasNextPage) {
    statuses.push(mapCommitState(rollup.state));
  }
  return CI_SEVERITY.find((status) => statuses.includes(status)) || 'unknown';
}

// GraphQL drops the "[bot]" suffix that the REST API uses
export function actorLogin(actor: any): string {
  if (!actor?.login) return 'unknown';
  return actor.__typename === 'Bot' && !actor.login.endsWith('[bot]') ? `${actor.login}[bot]` : actor.login;
}

export function nodesOf(connection: any): any[] {
  return (connection?.nodes || []).filter(Boolean);
}

export function sameLogin(a: string | null | undefined, b: string): boolean {
  return !!a && a.toLowerCase() === b.toLowerCase();
}

export interface PartialError {
  message: string;
  path: (string | number)[];
}

/** Octokit throws when a response has errors, even if most of its data is good. */
export async function graphqlKeepingPartialData(
  client: Octokit,
  query: string,
  variables: Record<string, unknown>,
  isUsable: (data: any) => boolean
): Promise<{ data: any; errors: PartialError[] }> {
  try {
    return { data: await client.graphql(query, variables), errors: [] };
  } catch (err: any) {
    if (Array.isArray(err?.errors) && isUsable(err.data)) {
      return {
        data: err.data,
        errors: err.errors.map((e: any) => ({
          message: redactSecrets(String(e?.message || 'Unknown GraphQL error')),
          path: Array.isArray(e?.path) ? e.path : [],
        })),
      };
    }
    throw err;
  }
}

/** GitHub's own message, without anything secret. */
export function errorMessage(err: any): string {
  return redactSecrets(String(err?.message || err || 'Unknown error'));
}

/** Runs `task` for every item, at most `limit` at a time. Results keep the order of `items`. */
export async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export function isRateLimit(err: any): boolean {
  const remaining = err?.response?.headers?.['x-ratelimit-remaining'];
  const types = [...(err?.errors ?? []), ...(err?.data?.errors ?? [])].map((error: any) => error?.type);
  return (
    err?.status === 429 ||
    types.includes('RATE_LIMITED') ||
    (err?.status === 403 && (String(remaining) === '0' || !!err.response?.headers?.['retry-after'])) ||
    /rate limit/i.test(String(err?.message ?? ''))
  );
}
