# CABIN WORKSPACE SYSTEM SPECIFICATION FOR AGENTS

## MONOREPO MAP
```json
{
  "apps/desktop": {
    "entry": "src/main.ts",
    "preload": "src/preload.ts",
    "type": "Electron Main Process",
    "privilege": "Full Node.js API (fs, child_process, sqlite3, git CLI)",
    "ipc": "src/ipc/{settings,reviews,github,inbox,util}.ts, listed in src/ipc/index.ts, registered with handle() from src/ipc/context.ts",
    "services": "src/settings-service.ts (token encryption), src/sync-service.ts, src/inbox-service.ts, src/review-history.ts, src/window.ts, src/validators.ts",
    "automation": "src/automation/ (engine.ts is pure, executor.ts is the only writer, automation-service.ts keeps the state)"
  },
  "packages/ui": {
    "type": "React Frontend",
    "framework": "Vite+React+TS",
    "state": "Zustand (src/store.ts)",
    "query": "React Query"
  },
  "packages/database": {
    "type": "SQLite wrapper",
    "file": "src/index.ts",
    "api": "CabinDatabase (settings, repositories, review_sessions, cached_pull_requests)"
  },
  "packages/shared": {
    "type": "Types & Schemas",
    "file": "src/index.ts",
    "library": "Zod validations & domain types"
  },
  "packages/github": {
    "type": "GitHub API Client",
    "file": "src/index.ts",
    "modules": "src/common.ts (CI mapping, partial GraphQL errors, mapLimit), src/inbox.ts (reads), src/inbox-actions.ts (writes). Feature modules take GitHubService.client",
    "library": "Octokit"
  },
  "packages/git": {
    "type": "Git CLI Client",
    "file": "src/index.ts",
    "library": "git executable through execFile (src/runner.ts), never a shell"
  },
  "packages/workers": {
    "type": "Static Analysis Pipeline Units",
    "file": "src/index.ts",
    "units": ["GitWorker", "GitHubWorker", "CIWorker", "MergeWorker", "DCOWorker", "DiscussionWorker", "RepositoryContextWorker"]
  },
  "packages/review-engine": {
    "type": "Worker pipeline orchestrator",
    "file": "src/index.ts",
    "api": "ReviewPipeline"
  },
  "packages/providers": {
    "type": "AI review process spawner",
    "file": "src/index.ts",
    "api": "AntigravityProvider"
  }
}
```

## LIFECYCLES & FLOWS
### Sync Loop
`apps/desktop/src/main.ts` -> 3s post-boot -> repeat every 10m.
Throttle: minimum 2m window unless `force=true`. Callers that arrive during a sync share its promise.
`GitHubService.fetchAssignedReviews()` -> one transaction replaces `cached_pull_requests` -> Emit `github:pending-updated`.
* Two GraphQL searches, deduplicated: `involves:LOGIN` and `user:LOGIN`. Both exclude PRs authored by the user.
* PRs on repositories the user owns are always included. Others need fresh activity, a review request or an assignment.
* A failed sync never touches the cache. Forced: `fetchPendingReviews` rejects. Background: emit `github:sync-error`.

### Maintainer Inbox
`InboxService` (`ctx.inbox`: `get()`, `refresh(force)`) -> `fetchInbox(client)` -> document `inbox` -> Emit `inbox:updated`. Same 10m loop, 2m throttle and shared promise as the sync loop.
* Holds all open PRs on non-archived repositories the user owns, including the user's own and bots. Types: `packages/shared/src/maintainer.ts`.
* A failed refresh keeps the last snapshot. Problems with one PR or repository become `warnings`.
* Runs that wait for approval are missing from `statusCheckRollup`. They come from `GET /actions/runs?status=action_required` and count only for the PR's current head SHA. Such a PR is never `passed`.
* `decideNextAction` is pure. Order: draft, held runs, conflicts, changes requested, failed CI, pending CI, mergeable, review. An approval older than the head commit leads to `review`.
* Every action in `inbox-actions.ts` takes a `PinnedPullRef`, re-reads the PR and refuses if the head moved or the PR is closed. It returns an `ActionResult`; it does not throw.
* `mergeMany` accepts at most 25 PRs, only from `DEPENDENCY_BOTS`, because any GitHub App can open a PR as a bot.
* The UI confirms actions, main logs them (`[Action]`) and refreshes the inbox in the background.

### Contributors
`src/contributor-service.ts` -> `fetchContributorData()` (`packages/github/src/contributors.ts`) -> documents `contributors` and `contributor-policy` -> Emit `contributors:updated`.
Throttle: 5m unless forced or the token changed. A part GitHub fails to return keeps its earlier data and adds a warning.
* Claims are read from comments by `readClaimIntent()` (`claim-text.ts`). It prefers missing a phrase over a false claim; add every new phrase to its tests.
* `assignClaim()` reads the issue again and checks that GitHub really assigned the person.

### Context Pipeline
`ReviewPipeline.execute()` sequence:
1. `GitHubWorker` (15%): Fetches PR details, commits, changed files via `githubService`.
2. `GitWorker` (40%): Clones without checkout, fetches `+refs/pull/PR_NUMBER/head:refs/cabin/pr/PR_NUMBER` and the target branch, verifies the head SHA, then checks it out detached. The contributor's branch name is never used and there is no fallback.
3. `CIWorker` (55%): Check runs (`listForRef`) and combined status (`getCombinedStatusForRef`), worst one wins. `action_required` and `stale` => `pending`; `cancelled` and `startup_failure` => `failed`; unrecognised => `unknown`. `mapCiStatus` in `packages/github` must follow the same rules.
4. `MergeWorker` (70%): Validates branch mergeability state (`mergeable`, `mergeable_state`).
5. `DCOWorker` (80%): Reads the commits in `mergeBase..headSha`, parses message & body for `/Signed-off-by:\s+([^<]+)\s+<([^>]+)>/i`.
6. `DiscussionWorker` (90%): Parses issue comments, reviews, inline comments. Aggregates unresolved conversations, questions (`?`), change requests.
7. `RepositoryContextWorker` (95%): Extracts `README.md`, `CONTRIBUTING.md`, issue/PR markdown templates.
Output: Unified JSON metadata payload.

`prepare` and the diff for an AI review share one clone, so main runs them one at a time per `owner/repo` (`KeyedLock`).

### AI CLI Runner
`AntigravityProvider.review({ diff, prNumber, executablePath, onLog })` and `.chat({ prNumber, executablePath, question, context, onLog })`:
* No simulation. An empty, `mock` or `demo` path throws an error that asks for the CLI path in Settings.
* Main computes the diff with `GitService.getPullRequestDiff()`. The diff and chat context are passed as untrusted text.
* Spawns the executable without a shell, in an empty temporary directory, with an allowlisted environment. The GitHub token is never passed.
* Streams output to the frontend via `review:log-update` / `review:chat-log`.

### Review History
* A submitted review stores the AI result that the UI passes in, or `null` when no AI review ran. Never invent one.
* Resolving locally stores the decision `resolved_locally` with a `null` result and does not contact GitHub.

### Automation
* `AutomationService.evaluate()` turns enabled rules and the last `inbox` / `contributors` snapshots into proposals. It never contacts GitHub.
* Only `approve(id)` writes to GitHub. `executeProposal` re-reads the item first and refuses when it changed. Never add a path that sends without a decision, or an auto-approve option.
* A proposal is saved as `sending` before the call. One found in that state after a restart becomes `failed`.
* Proposal ids hash rule, target, effect and activity, so decided situations are not raised again. Pruned ids are kept.
* Documents: `automation-rules`, `automation-replies`, `automation-proposals`.
* `packages/ui/src/lib/automation.ts` mirrors the template and trigger tables of `apps/desktop/src/automation`; a test compares them.

## SECURITY RULES
* The GitHub token is encrypted with Electron `safeStorage`; only ciphertext is stored (`settings.githubTokenEncrypted`). A plaintext `githubToken` row from an older version is migrated at startup. The renderer only sees `hasGithubToken`.
* Every IPC handler is registered with `handle()`, which checks the sender and validates all arguments with zod.
* Never accept a filesystem path from the renderer. Derive it with `resolveRepoPath(reposDir, owner, repo)`.
* The window is sandboxed, so `preload.ts` may import only types from `@cabin/shared`. Navigation, new windows and permission requests are denied; https links open in the browser.

## IPC INTERFACE (preload.ts)
`window.electronAPI`:
* `getSettings()` -> `db:get-settings` -> `Promise<PublicSettings>`
* `saveSettings(update: SettingsUpdate)` -> `db:save-settings` -> `Promise<void>` (omitted fields stay, empty `githubToken` removes it)
* `getRepositories()` -> `db:get-repositories` -> `Promise<Repository[]>`
* `saveRepository(repo)` -> `db:save-repository` -> `Promise<void>`
* `deleteRepository(id)` -> `db:delete-repository` -> `Promise<void>`
* `getReviewSessions()` -> `db:get-review-sessions` -> `Promise<ReviewSession[]>`
* `fetchPendingReviews(force)` -> `github:fetch-pending` -> `Promise<PullRequest[]>` (returns cached instantly, syncs in background)
* `prepareReview(owner, repo, prNumber, targetBranch)` -> `review:prepare` -> `Promise<PipelineResult>` (`targetBranch` may be empty)
* `runAIReview(owner, repo, prNumber, targetBranch)` -> `review:run-ai` -> `Promise<ReviewResult>` (main uses the base branch GitHub reports)
* `askAntigravity(owner, repo, prNumber, question, context)` -> `review:chat` -> `Promise<string>`
* `submitDecision(owner, repo, prNumber, action, comment, reviewResult | null)` -> `github:submit-review` -> `Promise<void>`
* `resolveReviewLocally(owner, repo, prNumber, comment)` -> `review:resolve-locally` -> `Promise<void>`
* `fetchPRDetails(owner, repo, prNumber)` / `getRepoLabels(owner, repo)` / `getRepoAssignees(owner, repo)` -> `github:*`
* `openExternal(url)` / `openLocalFolder(owner, repo)` / `playBeep()` -> `util:*`
* `addLabels` / `removeLabel` / `addAssignees` / `removeAssignees` -> Direct Octokit bridges.
* `getInbox()` -> `inbox:get` -> `Promise<InboxSnapshot>` (cache only)
* `refreshInbox(force?)` -> `inbox:refresh` -> `Promise<InboxSnapshot>` (rejects on failure)
* `approveWorkflowRuns(ref)` -> `inbox:approve-ci` -> `Promise<ActionResult>`
* `mergePullRequest(ref, method, allowWithoutChecks)` -> `inbox:merge` -> `Promise<ActionResult>`
* `mergeBotPullRequests(refs, method)` -> `inbox:merge-bots` -> `Promise<ActionResult[]>`
* `rerunFailedChecks(ref)` -> `inbox:rerun` -> `Promise<ActionResult>`
* `onInboxUpdated(callback)` -> Listens to `inbox:updated`.
* `getAutomation()` / `saveAutomationRules(rules)` / `saveSavedReplies(replies)` / `evaluateAutomation()` -> `automation:get` / `save-rules` / `save-replies` / `evaluate`
* `approveProposal(id, editedBody?)` / `dismissProposal(id)` -> `automation:approve` / `automation:dismiss` -> `Promise<AutomationProposal>` (`status: 'failed'` carries `error`)
* `createWeeklyReport({ from, to, repositories })` -> `automation:report` -> `Promise<WeeklyReport>` (dates are `YYYY-MM-DD`, inclusive, local time)
* `onAutomationUpdated(callback)` -> Listens to `automation:updated`.
* `onReviewProgress(callback)` -> Listens to `review:progress-update`.
* `onReviewLog(callback)` -> Listens to `review:log-update`.
* `onPendingReviewsUpdated(callback)` -> Listens to `github:pending-updated`.
* `getContributors()` / `refreshContributors(force)` -> `contributors:get` (cached) / `contributors:refresh` -> `Promise<ContributorSnapshot>`
* `getContributorPolicy()` / `saveContributorPolicy(policy)` -> `contributors:get-policy` / `contributors:save-policy`
* `assignClaim(input)` / `unassignClaim(ref, login)` -> `contributors:assign` / `contributors:unassign` -> `Promise<ActionResult>` (a refusal is `ok: false`, not an exception)
* `onContributorsUpdated(callback)` -> Listens to `contributors:updated`.
* `onSyncError(callback)` -> Listens to `github:sync-error`.
* `onAntigravityChatResponse(callback)` -> Listens to `review:chat-log`.

## DB SCHEMA (cabin.db)
```sql
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE repositories (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL, local_path TEXT NOT NULL, last_synced_at TEXT);
CREATE TABLE review_sessions (id TEXT PRIMARY KEY, pr_number INTEGER NOT NULL, repository_id TEXT NOT NULL, repo_name TEXT NOT NULL, repo_owner TEXT NOT NULL, decision TEXT NOT NULL, reviewed_at TEXT NOT NULL, ai_summary TEXT NOT NULL, review_result_json TEXT NOT NULL, discussion_summary_json TEXT NOT NULL, worker_logs_json TEXT NOT NULL, FOREIGN KEY(repository_id) REFERENCES repositories(id));
CREATE TABLE cached_pull_requests (id TEXT PRIMARY KEY, pr_number INTEGER NOT NULL, repository_id TEXT NOT NULL, repo_name TEXT NOT NULL, repo_owner TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL, author_avatar_url TEXT, requested_date TEXT NOT NULL, labels_json TEXT NOT NULL, ci_status TEXT NOT NULL, merge_conflict_status TEXT NOT NULL, dco_status TEXT NOT NULL, last_updated TEXT NOT NULL, ai_status TEXT NOT NULL, review_status TEXT NOT NULL, branch_name TEXT NOT NULL, target_branch TEXT NOT NULL, description TEXT, assignees_json TEXT);
```

* `review_result_json` holds the JSON value `null` when no AI review ran.
* Foreign keys are not enforced: history must outlive its repository row.
* All `CabinDatabase` calls run one at a time, because they share a connection with open transactions.

## BUILD & RUN
```bash
npm install
npm run build:all
npm run dev:ui
npm run dev:desktop
npx vitest run
```

## STRICT CODING CONSTRAINTS
* No node module/electron imports in React components. Access main process state exclusively via `window.electronAPI`.
* Types first: Write schema additions in `packages/shared/src/index.ts`, rebuild `shared`, then implement elsewhere.
* Contributor content is untrusted: git runs through `GitRunner` only, and checkouts stay detached at `refs/cabin/pr/PR_NUMBER`.
* Database modifications must utilize try-catch ALTER TABLE wrappers in `CabinDatabase.initialize` for seamless schema migrations.
