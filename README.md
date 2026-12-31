# Cabin — The workspace for code reviewers

![Cabin Banner](./Banner.png)

> **Cabin** is a local-first development workspace and workflow orchestration platform for open-source maintainers and code reviewers.
> 
> *It is not "yet another AI PR reviewer." It is the operating system for code review.*

---

## 💡 The Philosophy: Workflow Orchestration > AI Reviewers

The market for AI code reviewers is heavily commoditized. Modern developers already have GitHub Copilot, Claude Code, Cursor, Antigravity, and Gemini CLI embedded directly into their editors. 

**The real bottleneck for code maintainers is not the review intelligence itself—it's the workflow orchestration and context gathering.**

### The Problem
Before a maintainer can even begin assessing code, they must manually coordinate a multi-step context collection ritual:
1. Open GitHub and navigate notifications.
2. Read the issue and the surrounding discussion.
3. Understand previous review comments.
4. Verify CI status, test results, and merge conflicts.
5. Fetch the branch locally to run test suites or manually inspect suspicious code blocks.
6. Run local scripts, linters, or AI tools.

Currently, **90% of a maintainer's time is spent gathering context, and only 10% is spent applying human judgment.**

### The Solution: Cabin
Cabin reverses this ratio. It treats GitHub as a database and provides a dedicated, high-performance local workspace where the entire pipeline is automated in the background. 

```
[ GitHub Event ] ──> [ Cabin Local Engine ] ──> [ Gathers Context, Runs Git, Spawns AI ] ──> [ Decision Dashboard ] ──> [ One-Click Approve ]
```

When a notification arrives, Cabin has already prepared the context in **10 seconds**:
* **CI & Checks**: CI passed, DCO signed, no merge conflicts.
* **Aggregated History**: "Contributor addressed accessibility requests and inline styles."
* **Local Run Results**: AI analysis generated, code rules verified.
* **Pre-Drafted Comments**: Smart suggestions ready to post.

You read, decide, and click.

---

## 🏗️ Architecture: Local-First Desktop App

Cabin is designed as a **clean monorepo desktop application** utilizing **Electron** to bridge the high-privilege operations of your machine (filesystem, git, process spawning) with a rich **React** UI dashboard.

```
                    ┌──────────────────────────────────┐
                    │       React UI (packages/ui)     │
                    │   Tailwind + Zustand + Motion    │
                    └─────────────────┬────────────────┘
                                      │ Electron IPC (preload)
                    ┌─────────────────▼────────────────┐
                    │      Electron Main Process       │
                    │      (apps/desktop/src)          │
                    └──────┬──────────┬──────────┬─────┘
                           │          │          │
         ┌─────────────────▼──┐ ┌─────▼──────┐ ┌─▼──────────────────┐
         │ Local Filesystem   │ │ SQLite DB  │ │ CLI Spawner        │
         │ (Repo Clones)      │ │ (Settings, │ │ (Spawn git, ag,   │
         │ ~/Cabin/repos/     │ │ Cache, etc)│ │ other local tools)│
         └────────────────────┘ └────────────┘ └────────────────────┘
```

### Why Electron + React?
* **Zero Browser Sandboxing Limits**: The browser cannot execute terminal commands or clone repositories. Electron's main process handles all high-privilege tasks.
* **Private and Secure**: Credentials stay on your machine. Code leaves it only for GitHub, and for the AI tool you choose when you ask it for a review.
* **No Server Costs or Complex Deployments**: Database operations use SQLite locally inside your home directory.
* **Flexible CLI Integration**: Spawning AI command-line tools, `git`, or other linters uses Node.js `child_process.spawn()`.

---

## 📦 Package Workspace Structure

The project is managed as an npm workspace monorepo:

```
Dev/
├── package.json                    # Root workspace manager and script launcher
├── tsconfig.json                   # Shared TypeScript compiler options
├── apps/
│   └── desktop/                    # Electron Shell (main and preload processes)
└── packages/
    ├── ui/                         # React UI Frontend (Vite + Tailwind + Zustand + Router)
    ├── database/                   # SQLite controller (sqlite3 + sqlite promise wrapper)
    ├── github/                     # Octokit adapter for GitHub API reviews & comments
    ├── git/                        # git CLI wrapper for repository checkouts
    ├── workers/                    # Pipeline workers (Git, CI, DCO, Merge, Discussion, Context)
    ├── review-engine/              # Loads a review from GitHub, prepares a local copy on request
    ├── providers/                  # AI Providers (runs the Antigravity, Codex or Claude CLI)
    └── shared/                     # Zod schemas, models, and TypeScript types
```

---

## 🚀 How It Works

### 1. Maintainer Workspace
* **Dashboard**: pull request timeline, merge trend, the next thing to do, and your repositories. Star them and drag them into your own order.
* **Inbox**: every open pull request on your repositories, sorted by what it needs from you: approve CI, review or merge. Snooze items, keep private notes and merge dependency updates together.
* **Issues**: what needs your answer, what is free, in progress or in review. Reply, label, assign and close in a side panel or in bulk, and turn a rough note into an issue with AI help.
* **Background reviews**: select pull requests and let the AI review them while you work elsewhere. A panel on every page shows the progress and the results.
* **Contributors**: the people behind the work, and pull requests that overlap.
* **Automation**: rules that suggest comments, labels and assignments. Nothing is sent until you approve that exact suggestion.
* **Command palette**: `Cmd+K` to jump anywhere, `?` for all shortcuts.

### 2. Review Page and Local Copy
Opening a pull request reads everything from GitHub, so it takes seconds and needs no clone. When you want the code on your disk, ask for a local copy:
* Clones the repository to `~/Cabin/repositories/` if it doesn't exist.
* Fetches the pull request and checks out its exact head commit.

### 3. Worker System
Every worker has one responsibility and they run in parallel. One that fails shows "unknown" instead of blocking the page:
* **CI Worker**: Fetches commit statuses, check runs and workflow runs that wait for approval.
* **Merge Worker**: Verifies branch mergeability and detects conflicts.
* **DCO Worker**: Checks the sign-off of every commit.
* **Discussion Worker**: Synthesizes issue and review comments into structured threads.
* **Repository Context Worker**: Reads the contributing guide, PR template and npm scripts of the base branch.

### 4. AI CLI Runner (The child_process Bridge)
Cabin runs an AI command-line tool that you have installed and signed in to: Antigravity (`agy`), Codex (`codex`) or Claude (`claude`). Choose the default in Settings, or turn AI off. One pull request can be reviewed by several tools and compared.

Reviews run in the background, two at a time, whatever page is open. The queue survives a restart.

The tool runs in its strictest mode, in an empty directory and without your GitHub token. It gets only the diff or the question, and returns findings that Cabin validates. Nothing is posted to GitHub until you submit it.

### 5. Automated Chores & Comment Generator
Review findings are mapped to editable markdown templates. You can click a button, preview the generated comment (optionally humanized by an LLM), and post it directly to GitHub in a single action.

---

## 🛠️ Development Setup & How to Run

### Prerequisites
* **Node.js**: Version 22.12 or higher is required.
* **Git CLI**: Installed and configured on your machine's path.
* **GitHub Personal Access Token (PAT)**: A classic token with the `repo` scope. Add `workflow` only to merge pull requests that change workflow files. Cabin encrypts it with your system keychain.

### 1. Initial Installation
Clone the repository, navigate to the directory, and install all workspace dependencies:
```bash
npm install
```

### 2. Compile All Workspace Packages
Before running the application, you must build all local packages in the correct dependency order. We provide a helper command that does this automatically:
```bash
npm run build:all
```
> [!NOTE]
> Since this is a monorepo, if you modify any code inside `packages/*` (e.g., `@cabin/shared`, `@cabin/database`), you must re-run `npm run build:all` (or build that specific package using `npm run build -w packages/<package-name>`) for those changes to propagate to the Electron main process or UI.

---

### 🚀 Running in Development Mode

To run Cabin in local development with hot-reloading for the frontend:

1. **Start the Frontend UI Dev Server (Terminal 1)**
   This starts the Vite development server for the React UI:
   ```bash
   npm run dev:ui
   ```
   The UI will now be serving and hot-reloading on `http://localhost:5173`.

2. **Launch the Electron App (Terminal 2)**
   This compiles the Electron main process code and launches the Electron application shell:
   ```bash
   npm run dev:desktop
   ```
   * Electron automatically detects development mode and loads the UI from `http://localhost:5173`.
   * The Chromium developer tools will automatically open side-by-side with the dashboard for easy debugging.

---

### 🔧 Troubleshooting Common Development Issues

#### 1. Changes in `packages/` are not appearing
* **Cause**: You edited a file under `packages/database`, `packages/shared`, etc., but did not recompile the TypeScript output.
* **Fix**: Run `npm run build:all` to compile all packages, or compile the specific package you edited:
  ```bash
  npm run build -w packages/<package-name>
  ```

#### 2. Port `5173` is already in use
* **Cause**: Another Vite process is running.
* **Fix**: Find and kill the process using port 5173, or let Vite assign a different port. Note that if Vite uses a different port (e.g. `5174`), you may need to update the load URL in `apps/desktop/src/window.ts` (`DEV_URL`) to match.

#### 3. Database lock or migration issues
* **Cause**: Schema changes mismatch with local database.
* **Fix**: Delete or rename the local database file at `~/Cabin/settings/cabin.db` to let the app recreate it on the next launch. Alternatively, ensure database schema additions implement `try/catch ALTER TABLE` wrappers in `CabinDatabase.initialize`.

#### 4. GitHub API authentication issues
* **Cause**: Missing or invalid Personal Access Token (PAT).
* **Fix**: Ensure your GitHub PAT has the `repo` scope. Enter this token in the Settings screen of the Cabin dashboard.

