import { GitHubService, OpenIssues, readOpenIssues } from '@cabin/github';

type Client = GitHubService['client'];

/** Two refreshes that start together may be a moment apart. */
const SAME_MOMENT_MS = 2000;
const MAX_AGE_MS = 60 * 1000;

/** Lets everything that is derived from the open issues share one read of them. */
export class OpenIssuesReader {
  private last: { client: Client; startedAt: number; result: Promise<OpenIssues> } | null = null;

  constructor(private readIssues: typeof readOpenIssues = readOpenIssues) {}

  /** With `freshSince`, a result is only reused when its read started at about that time or later. */
  read(client: Client, freshSince: number = Date.now() - MAX_AGE_MS): Promise<OpenIssues> {
    if (this.last?.client === client && this.last.startedAt >= freshSince - SAME_MOMENT_MS) return this.last.result;
    const entry = { client, startedAt: Date.now(), result: this.readIssues(client) };
    this.last = entry;
    entry.result.catch(() => {
      if (this.last === entry) this.last = null;
    });
    return entry.result;
  }

  /** Call after a change on GitHub: anything read before is out of date. */
  invalidate(): void {
    this.last = null;
  }
}
