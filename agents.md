# CABIN WORKSPACE SYSTEM SPECIFICATION FOR AGENTS

## MONOREPO MAP
```json
{
  "apps/desktop": {
    "entry": "src/main.ts",
    "preload": "src/preload.ts",
    "type": "Electron Main Process",
    "privilege": "Full Node.js API (fs, child_process, sqlite3, git CLI)",
    "ipc": "src/ipc/{settings,reviews,review-jobs,ai,github,inbox,contributors,automation,workspace,util,issues,activity,repo-rules,auto-assign}.ts, listed in src/ipc/index.ts, registered with handle() from src/ipc/context.ts",
    "services": "src/settings-service.ts (token encryption), src/sync-service.ts, src/inbox-service.ts, src/contributor-service.ts, src/issue-service.ts, src/open-issues.ts (shared read), src/issue-draft.ts, src/workspace-service.ts, src/prefs-service.ts, src/notification-service.ts, src/activity-service.ts, src/repo-rules-service.ts, src/workspace-setup.ts, src/menu.ts, src/window-state.ts, src/review-history.ts, src/writing-style-service.ts, src/window.ts, src/validators.ts",
    "reviewQueue": "src/review-queue/ (review-queue-service.ts runs the jobs, setup.ts connects it to Electron)",
    "automation": "src/automation/ (engine.ts is pure, executor.ts is the only writer, automation-service.ts keeps the state)",
    "autoAssign": "src/auto-assign/ (decide.ts is pure, auto-assign-service.ts runs it and keeps the log)"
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
    "modules": "src/common.ts (CI mapping, partial GraphQL errors, mapLimit), src/inbox.ts (reads), src/inbox-actions.ts (writes), src/workspace.ts (reads), src/issue-facts.ts (the one query for open issues), src/issues.ts (stages, detail, options), src/issue-actions.ts (writes), src/issue-templates.ts, src/pull-diff.ts (diff and its parser), src/review-context.ts (what a review reads), src/submit-review.ts, src/conversations.ts (threads, own comments). Feature modules take GitHubService.client",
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
    "api": "loadReview, prepareLocalCopy"
  },
  "packages/providers": {
    "type": "AI review process spawner",
    "file": "src/index.ts",
    "modules": "src/runner.ts (process handling), src/prompts.ts, src/output.ts (validation), src/registry.ts (detection), src/tools/*.ts (one adapter per CLI), src/review/ (prompt and checks of a review), src/writing/ (texts for people)",
    "api": "CliProvider, detectTools, locateTool, stopAllRuns"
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
### Workspace Overview, Preferences and Notifications
`createWorkspaceServices` (`src/workspace-setup.ts`) builds `ctx.workspace`, `ctx.prefs` and `ctx.notifications`, and sets the menu. Types: `packages/shared/src/workspace.ts`.
* `WorkspaceService` -> `fetchWorkspace(client, now)` -> document `workspace` -> Emit `workspace:updated`. Same 10m loop, 15m throttle.
* The history comes from three light searches (old and open, created in 365 days, older but closed in 365 days). A range over GitHub's 1000 results is split by date; `historyTruncated` is true when that is not enough.
* `PrefsService` owns the documents `workspace-prefs`, `snoozes` and `notes`. Nothing in them is sent to GitHub. Each preference field is validated on its own when read. Updates use `WorkspacePrefsUpdateSchema`, because the shared schema's defaults would reset omitted fields.
* A snooze ends when its time passes or the head SHA in the inbox differs from the recorded one.
* `NotificationService.update()` runs after a snapshot was stored. It compares the documents `inbox` and `contributors` with the ones it saw before, through the pure `diffNotifications`, and keeps the latest 1000 in the document `notifications`. Ids are deterministic. `start()` must run before the first refresh. Only repositories that pass `mayNotify` are listed.
* Desktop popups follow `DesktopTrigger`: a kind, or `needs_reply` for any entry with `needsReply`. `collectCatchUp()` holds popups back at the start; `finishCatchUp()` shows one summary for all of them.
* The dock badge counts inbox items with `approve_ci`, `review` or `merge` that are not snoozed.
* `src/menu.ts` has no reload role: CmdOrCtrl+R sends the command `refresh`. `CABIN_DEVTOOLS=1` opens the developer tools at start. Window bounds are kept in `window-state.json` in Electron's `userData`.

### Activity
`ActivityService` (`ctx.activity`) -> `fetchActivity()` (`packages/github/src/activity.ts`) -> `notifications.addActivity()` -> document `activity-cursor` -> Emit `activity:updated`. Same 10m loop after the contributors, 5m throttle.
* One query finds the newest change per owned repository; only repositories with news since their cursor are read. Bots, the user's own activity and edits of old comments are left out.
* A cursor moves only after the notifications were stored, and only when the whole repository could be read. First read: 24 hours back. Later: at most 14 days. Limits that cut something off give a warning.
* `needsReply`: `asksMaintainer()` and no later comment or review by the user. An answer on GitHub clears it with the next read.
* A comment that already is a `claim_requested` entry is dropped by `mergeNotifications`.
* `awaySince` is the last time a Cabin window had the focus before this start (document `last-used`). The dashboard lists unread entries by `foundAt`, not `createdAt`.
* Excerpts are contributor text: plain text only.

### Review Page Data
`loadReview(github, owner, repo, prNumber)` in `packages/review-engine` reads everything from GitHub, without a clone. After `GitHubWorker` (PR details) the parts run in parallel. A part that fails gives `unknown` and a failed `workerLogs` entry; only missing PR details reject.
* `CIWorker`: check runs, combined status and runs that wait for approval; the worst one wins. `action_required` and `stale` => `pending`; `cancelled` and `startup_failure` => `failed`; unrecognised => `unknown`. Held runs are never `passed`; when they cannot be checked, `passed` becomes `unknown`. `mapCiStatus` in `packages/github` must follow the same rules.
* `MergeWorker`: `mergeable` and `mergeable_state`.
* `DCOWorker`: PR commits without merge commits, each needs a `Signed-off-by: Name <mail>` line. No commits, an error or more than 250 commits => `unknown`.
* `DiscussionWorker`: issue comments, reviews, inline comments, thread state.
* `RepositoryContextWorker`: contributing guide, PR template and npm scripts from the contents API at the base branch.

`prepareLocalCopy()` clones only on request (`review:prepare-local`). `GitWorker` clones without checkout, fetches `+refs/pull/PR_NUMBER/head:refs/cabin/pr/PR_NUMBER` and the target branch, verifies the head SHA, then checks it out detached. The contributor's branch name is never used and there is no fallback. Main runs it one at a time per `owner/repo` (`cloneLock` in `src/clones.ts`).

### Background AI Reviews
`ReviewQueueService` (`apps/desktop/src/review-queue/`, `ctx.reviews`) runs reviews in the main process. Types: `packages/shared/src/review-jobs.ts`. Table `review_jobs`.
* `MAX_PARALLEL` = 2, first in first out by `position`; `first: true` goes to the front. A PR and tool that is waiting or running keeps its job. A ready result stays until its replacement is ready; failed and cancelled jobs are replaced at once.
* States: `fetching` -> `reviewing` -> `writing` -> `ready`. See "Review and Writing" for the steps. When only the writing fails, the result uses plain templates and is still `ready`.
* The diff comes from `fetchPullDiff()` (`packages/github/src/pull-diff.ts`). The head SHA is read before and after, so the diff belongs to `headSha`. Too large diffs are joined from file patches; missing ones set `incomplete`, which forces `needs_manual_review`.
* Every change goes through `change()`: memory at once, then the database, then one `reviews:updated` per 200 ms.
* At start, `fetching`, `reviewing` and `writing` jobs go back to `waiting`. `stop()` on quit leaves them unfinished on purpose.
* After 3 tool failures in a row the waiting jobs of that tool fail with the reason. GitHub errors do not count.
* `outdated` is recomputed by `updateHeads()` from the inbox and from `review:load`. Heads read before a job started are ignored.
* Finished jobs are kept for 30 days, at most 300.
* One desktop notification per finished batch, not while a window is focused or in quiet hours. A click sends `reviews:open`.

### Review and Writing
The quality comes from these steps, not from a tool. They are the same for every tool.
1. `fetchReviewContext()` reads the PR text, linked issues, changed files at the head commit, discussion, failed checks, contributing guide and file list. Every part except the diff is optional. `readFiles()` reads only blobs listed in the tree of that commit.
2. `CliProvider.review()` asks for findings. When the answer names `needFiles` that exist, one second round follows with their content. Never more than two rounds. `buildReviewPrompt()` fills 200 KB in order of importance and says what was left out.
3. `src/review/check.ts` trusts no claim about a place: a finding needs a quote that exists in a changed file near a change; its line is corrected to the quote. `blocking` => `high`, other => `medium`, `sure: false` => `low`. Unsure missing points and guesses in the summary are dropped. The recommendation follows from the findings, never from the tool alone. Text that tries to steer the review stays a `high` finding.
4. `CliProvider.writeComments()` writes `comments` and `Finding.comment` from the checked findings in the style of the user. It never fails a review.
5. `checkWriting()` names every problem of a text; the phrases are in `src/writing/language.ts` only. Order: `finishText()` (safe repairs), check, one rewrite, template when a `serious` problem is left.
* Suggestion blocks are written by code, and only when the replacement covers one whole added line.
* `defuseMentions()` leaves only the author (or the person who asked) as a real mention. Never show AI text that did not pass it.
* `comments.request_changes` is empty when there is nothing to change.
* `writeText()` (`ai:write`) turns a note into a reply. Links and promises that the note lacks are refused.
* `WritingStyleService` owns the document `writing-style`. It learns once before the first review from public comments of the user, without texts that Cabin wrote. A saved style is never replaced automatically.
* `submitReview()` with line comments reads the head again, refuses when it moved, moves lines outside of the diff into the body, and is never repeated.
* `npm run eval:review [-- tool] [-- fixture]` scores the real tools on `scripts/eval/fixtures.mjs`. Run it after every change of a prompt.

### AI CLI Runner
`packages/providers`: `CliProvider(toolId).review()/.writeComments()/.writeText()/.chat()/.structured()` (any task with one zod-validated JSON answer), `detectTools(paths)`, `locateTool(id, path?)`, `stopAllRuns()`.
* Tools: `antigravity` (`agy`), `codex`, `claude`. Each has an adapter in `src/tools/` (`CliTool`): arguments, how the prompt is passed, how the answer is read, extra variables. `src/registry.ts` lists them. To add a tool, extend `AiToolIdSchema`, `AI_TOOL_LABELS`, the registry and the UI texts in `lib/ai.ts`.
* Shared guarantees in `src/runner.ts`, never per adapter: no shell, empty temporary working directory, environment allowlist, timeout, output cap, process-group kill. No GitHub token and no API keys are passed; tools use their own login.
* The diff and PR text are written by contributors. `src/prompts.ts` marks them as untrusted data and caps them at 200 KB. `src/output.ts` validates every review with zod.
* Every adapter uses the strictest mode of its CLI. `claude`: no tools. `codex`: read-only sandbox, and commands, web and connected apps disabled by feature name, because the sandbox alone still allows reading files and calling apps. `antigravity`: plan mode and sandbox, prompt in argv. Never add a flag that bypasses permissions.
* Detection uses the custom path, else `PATH`, `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`. A bad custom path is reported, never replaced.
* `aiTool: null` means AI is off; main then refuses every run. An explicit `tool` only overrides which tool is used.
* Reviews start only through the review queue. Quitting the app kills all running tools.
* UI: `src/ai-store.ts` keeps runs per PR and tool. `src/lib/compare.ts` matches findings by file and nearby line. A recommendation is never submitted automatically.

### Review History
* A submitted review stores the AI result that the UI passes in, or `null` when no AI review ran. Never invent one.
* Resolving locally stores the decision `resolved_locally` with a `null` result and does not contact GitHub.

### Issues
* `OpenIssuesReader` lets `IssueService` and `ContributorService` share one read of the open issues per cycle. Call `invalidate()` after any change to an issue.
* `decideStage` is pure. Order: unanswered question, open PR, assignee (quiet after `claimInactiveDays`), requests, free. The stage is never stored by hand.
* `applyIssueChange` reads the issue again first and answers with a refusal instead of an exception. Labels must exist, because GitHub creates unknown ones silently. An edit needs the `updatedAt` the user saw.
* Issue writes use `request: { retries: 0, failFast: true }`: never sent twice, and a rate limit is reported at once. A bulk change stops there and marks the rest as not done.
* Every path that assigns people goes through the shared `assignLock`, so the claim limit holds.
* `draftIssue` only suggests. It filters labels and similar issues to ones that exist. Never create an issue from it without the user.

### Automation
* `AutomationService.evaluate()` turns enabled rules and the last `inbox` / `contributors` snapshots into proposals. It never contacts GitHub.
* In `AutomationService`, only `approve(id)` writes to GitHub. The one exception in Cabin to "nothing without a decision" is `AutoAssignService` below: it only assigns people, and only in repositories listed in `RepoRules.autoAssign`. `executeProposal` re-reads the item first and refuses when it changed. Never add another path that sends without a decision, or an auto-approve option.
* A proposal is saved as `sending` before the call. One found in that state after a restart becomes `failed`.
* Proposal ids hash rule, target, effect and activity, so decided situations are not raised again. Pruned ids are kept.
* `getReplies()` swaps unedited default replies of older versions for the current ones. When a default changes, add its old text to `OLD_DEFAULT_BODIES`.
* Documents: `automation-rules`, `automation-replies`, `automation-proposals`.
* `packages/ui/src/lib/automation.ts` mirrors the template and trigger tables of `apps/desktop/src/automation`; a test compares them.

### Automatic Assignment
`AutoAssignService` (`ctx.autoAssign`) runs after each contributor or issue refresh and when a repository is switched on. Types: `packages/shared/src/repo-rules.ts`.
* `decideAutoAssign` is pure. Free issues only: the first person who asked, else the one author of an open closing PR. Anything doubtful becomes `needs_you`. Repositories with `complete: false` are skipped.
* Writes go through `ContributorService.assignAutomatically` with the shared `assignLock`: it re-reads the issue, checks that GitHub accepts the person and the live limit, and sends once. `RepoRules` are read again right before the write.
* At most 10 assignments per run, one run at a time. After a run that assigned somebody the next 5 minutes only update the log, because its own refresh starts a new run.
* An entry is saved as `failed` before the write, so a restart never repeats it. `failed` is never retried; it becomes `assigned` when GitHub shows the person.
* `undo(id)` unassigns and adds the person to `auto-assign-blocked` for that issue, for good.
* It never comments. The rule action `assign_requester` raises no proposals in these repositories.
* Documents: `repo-rules`, `auto-assign-log` (newest first, at most 200), `auto-assign-blocked`.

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
* `loadReview(owner, repo, prNumber)` -> `review:load` -> `Promise<LoadedReview>` (`pullRequest`, `headSha`, `discussionSummary`, `repositoryContext`, `workerLogs`, `prCommitCount`, `unsignedCommitCount?`)
* `prepareLocalCopy(owner, repo, prNumber)` -> `review:prepare-local` -> `Promise<{ localPath }>` / `getLocalPath(owner, repo)` -> `review:local-path` -> `Promise<string | null>`
* `getReviewJobs()` -> `reviews:list` -> `Promise<ReviewJob[]>` (queue order)
* `queueReviews(requests, { tool?, first? }?)` -> `reviews:queue` -> `Promise<ReviewJob[]>` (one per request, at most `MAX_JOBS_PER_BATCH`; rejects without token, tool or with AI off)
* `cancelReviewJobs(ids)` / `retryReviewJob(id)` / `markReviewJobsSeen(ids)` -> `reviews:cancel` / `reviews:retry` / `reviews:seen` -> `Promise<void>`
* `onReviewJobsUpdated(callback)` -> Listens to `reviews:updated` (all jobs). `onOpenReviews(callback)` -> Listens to `reviews:open`, buffered like `onNavigate`.
* `detectAiTools()` -> `ai:detect` -> `Promise<AiToolStatus[]>`
* `askAssistant(owner, repo, prNumber, question, context, tool?)` -> `review:chat` -> `Promise<string>`
* `submitDecision(owner, repo, prNumber, action, comment, reviewResult | null, inline?: { comments, headSha })` -> `github:submit-review` -> `Promise<void>` (at most `MAX_INLINE_COMMENTS`)
* `writeText({ ref, kind, note, current?, tool? })` -> `ai:write` -> `Promise<{ text }>` (posts nothing)
* `getWritingStyle()` / `saveWritingStyle(style)` / `learnWritingStyle()` -> `writing-style:get` / `save` / `learn` -> `Promise<WritingStyle>` (`learn` returns a proposal and does not save)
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
* `getAutoAssignments()` -> `auto-assign:list` -> `Promise<AutoAssignment[]>` / `undoAutoAssignment(id)` -> `auto-assign:undo` -> `Promise<ActionResult>`
* `previewAutoAssign(repos)` -> `auto-assign:preview` -> `Promise<AutoAssignPreview>` (reads only). `onAutoAssignmentsUpdated(callback)` -> Listens to `auto-assign:updated`.
* `onReviewProgress(callback)` -> Listens to `review:progress-update` (`ReviewProgressEvent`, carries the PR).
* `onReviewLog(callback)` -> Listens to `review:log-update` (`AiLogEvent` plus `jobId`). Filter by `jobId`.
* `getWorkspace()` / `refreshWorkspace(force?)` -> `workspace:get` / `workspace:refresh` -> `Promise<WorkspaceOverview>`
* `getPrefs()` / `savePrefs(update)` -> `prefs:get` / `prefs:save` -> `Promise<WorkspacePrefs>` (omitted fields stay)
* `getSnoozes()` / `snoozeItem(ref, until)` / `unsnoozeItem(ref)` -> `snooze:list` / `snooze:add` / `snooze:remove` -> `Promise<Snooze[]>`
* `getNotes()` / `saveNote({ key, body })` -> `notes:list` / `notes:save` -> `Promise<Note[]>` (an empty body deletes the note)
* `getNotifications()` / `markNotificationsRead(ids | 'all')` -> `notifications:list` / `notifications:read` -> `Promise<AppNotification[]>`
* `getActivity()` / `refreshActivity()` -> `activity:get` / `activity:refresh` -> `Promise<ActivityStatus>` (never rejects, see `error`). `onActivityUpdated(callback)` -> Listens to `activity:updated`.
* `onWorkspaceUpdated(callback)` / `onNotificationsUpdated(callback)` -> Listen to `workspace:updated` / `notifications:updated`.
* `onCommand(callback)` -> Listens to `app:command`: `palette`, `refresh`, `settings`, `go:1`..`go:7` (Dashboard, Inbox, Issues, Review Queue, Repositories, Contributors, Automation).
* `onNavigate(callback)` -> Listens to `app:navigate` with an `ItemRef`. Both keep the last event that arrives before the UI subscribes.
* `onReviewProgress(callback)` -> Listens to `review:progress-update`.
* `onReviewLog(callback)` -> Listens to `review:log-update`.
* `onPendingReviewsUpdated(callback)` -> Listens to `github:pending-updated`.
* `getContributors()` / `refreshContributors(force)` -> `contributors:get` (cached) / `contributors:refresh` -> `Promise<ContributorSnapshot>`
* `getContributorPolicy()` / `saveContributorPolicy(policy)` -> `contributors:get-policy` / `contributors:save-policy`
* `assignClaim(input)` / `unassignClaim(ref, login)` -> `contributors:assign` / `contributors:unassign` -> `Promise<ActionResult>` (a refusal is `ok: false`, not an exception)
* `onContributorsUpdated(callback)` -> Listens to `contributors:updated`.
* `getIssues()` / `refreshIssues(force?)` -> `issues:get` (cached) / `issues:refresh` -> `Promise<IssueSnapshot>`
* `getIssueDetail(ref)` / `getIssueOptions(owner, repo)` -> `issues:detail` / `issues:options` (cached 10 min)
* `changeIssues(refs, change)` -> `issues:change` -> `Promise<ActionResult[]>` (duplicate refs are merged)
* `createIssue(input)` -> `issues:create` -> `Promise<{ ok, message, ref, url }>`
* `draftIssue({ owner, repo, note, tool? })` -> `issues:draft` -> `Promise<{ draft, similar }>`
* `onIssuesUpdated(callback)` -> Listens to `issues:updated`.
* `onSyncError(callback)` -> Listens to `github:sync-error`.
* `onAssistantResponse(callback)` -> Listens to `review:chat-log` (`AiLogEvent`).

## DB SCHEMA (cabin.db)
```sql
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE repositories (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL, local_path TEXT NOT NULL, last_synced_at TEXT);
CREATE TABLE review_sessions (id TEXT PRIMARY KEY, pr_number INTEGER NOT NULL, repository_id TEXT NOT NULL, repo_name TEXT NOT NULL, repo_owner TEXT NOT NULL, decision TEXT NOT NULL, reviewed_at TEXT NOT NULL, ai_summary TEXT NOT NULL, review_result_json TEXT NOT NULL, discussion_summary_json TEXT NOT NULL, worker_logs_json TEXT NOT NULL, FOREIGN KEY(repository_id) REFERENCES repositories(id));
CREATE TABLE cached_pull_requests (id TEXT PRIMARY KEY, pr_number INTEGER NOT NULL, repository_id TEXT NOT NULL, repo_name TEXT NOT NULL, repo_owner TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL, author_avatar_url TEXT, requested_date TEXT NOT NULL, labels_json TEXT NOT NULL, ci_status TEXT NOT NULL, merge_conflict_status TEXT NOT NULL, dco_status TEXT NOT NULL, last_updated TEXT NOT NULL, ai_status TEXT NOT NULL, review_status TEXT NOT NULL, branch_name TEXT NOT NULL, target_branch TEXT NOT NULL, description TEXT, assignees_json TEXT);
```

* `review_jobs` holds one row per background review; `position` is the queue order and `result_json` the `ReviewResult` or `null`.
* `settings` rows for AI: `aiTool` (empty = off) and `aiToolPaths` (JSON). The `antigravityPath` row of older versions is migrated and removed at startup.
* `review_result_json` holds the JSON value `null` when no AI review ran.
* Foreign keys are not enforced: history must outlive its repository row.
* All `CabinDatabase` calls run one at a time, because they share a connection with open transactions.

## BUILD & RUN
```bash
npm start                  # update main, install, build what changed, open the app (scripts/start.mjs)
npm start -- --dev         # the same with live reload of packages/ui on port 5173
npm run build:all
npm test
npm run eval:review        # live check of every AI tool against small fixtures
```

`npm start` sets `CABIN_UI=built`, so `src/window.ts` loads `packages/ui/dist` instead of the Vite server. A new package must be added to `BUILD_ORDER` in `scripts/start.mjs` and to `build:all`.

## STRICT CODING CONSTRAINTS
* No node module/electron imports in React components. Access main process state exclusively via `window.electronAPI`.
* Types first: Write schema additions in `packages/shared/src/index.ts`, rebuild `shared`, then implement elsewhere.
* Contributor content is untrusted: git runs through `GitRunner` only, and checkouts stay detached at `refs/cabin/pr/PR_NUMBER`.
* Database modifications must utilize try-catch ALTER TABLE wrappers in `CabinDatabase.initialize` for seamless schema migrations.
