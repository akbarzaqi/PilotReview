# PilotReview

An end-to-end AI Pull Request review agent for GitHub with configurable per-repository rules, a review history & analytics dashboard, and an automated evaluation harness.

PilotReview listens to GitHub Pull Request webhooks, inspects diffs and source files through a bounded LLM tool-calling loop, posts grounded inline + summary review comments directly on the PR, and tracks developer feedback over time.

---

## Key Capabilities

- **Automated GitHub PR Reviews:** Handles `pull_request` (`opened`, `synchronize`, `reopened`) webhooks with constant-time HMAC-SHA256 verification, daily per-repo quotas, and asynchronous `pg-boss` job queueing with commit-level deduplication.
- **Grounded Tool-Use Agent:** Uses `list_changed_files`, `get_diff`, `read_file`, `post_inline_comment`, and `post_summary` with strict `MAX_STEPS` and token budgets, lockfile/binary/generated-file filtering, large-PR truncation notices, mandatory `read_file` grounding, diff-hunk line validation, max 8 inline comments/PR cap, and cross-commit comment deduplication.
- **Per-Repository Rules:** Configure focus areas (`security`, `bug`, `performance`, `readability`), strictness (`relaxed`, `standard`, `strict`), style-comment toggle, ignored glob paths, and custom instructions — loaded fresh on every review run.
- **Web Dashboard & Analytics:** GitHub OAuth login (`HttpOnly` signed session cookies + CSRF state), auto/manual GitHub App repository sync (`POST /api/repositories/sync`), review history with URL-synced filters, review detail view with manual re-run, cascade repository data deletion, and quality analytics (acceptance rate, avg comments/PR, review latency, weekly trends, and category breakdown).
- **Evaluation Harness (`eval/`):** 20-PR evaluation dataset (14 seeded-issue PRs + 6 clean PRs) with automated recall, precision, false-positive rate (FPR), and clean-PR noise scoring.

---

## Architecture

```mermaid
flowchart LR
  GH["GitHub App\n(PR Webhooks & API)"] -->|POST /webhooks/github| API["Fastify API\n(apps/api)"]
  API -->|Enqueue job| Q["pg-boss Queue\n(PostgreSQL)"]
  Q -->|Dequeue| W["Review Worker\n(apps/api)"]
  W -->|Tool loop: diff, read_file| LLM["OpenAI\n(Vercel AI SDK)"]
  W -->|Inline + summary comments| GH
  W -->|Persist reviews & telemetry| DB["PostgreSQL\n(Drizzle ORM)"]
  WEB["Next.js Dashboard\n(apps/web)"] -->|OAuth + REST API| API
  API -->|Sync installations| GH
  API --> DB
```

### Monorepo Structure

| Path | Package | Responsibility |
| --- | --- | --- |
| `apps/api` | `@reviewpilot/api` | Fastify HTTP server, GitHub webhook/OAuth/dashboard/analytics routes, `pg-boss` queue, and AI review agent |
| `apps/web` | `@reviewpilot/web` | Next.js 15 App Router landing page, review dashboard, repository settings, and analytics UI |
| `packages/db` | `@reviewpilot/db` | Drizzle ORM schema (`users`, `repositories`, `settings`, `reviews`, `comments`, `feedback`) & SQL migrations |
| `packages/shared` | `@reviewpilot/shared` | Shared Zod schemas, API DTOs, and default agent guardrails |
| `eval` | `@reviewpilot/eval` | Offline & live PR evaluation dataset, scorer, runner, and Markdown report generator |

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Language & Runtime | TypeScript 5.8 (ESM NodeNext), Node.js 22, pnpm 11 workspaces |
| Backend & Queue | Fastify 5, `pg-boss` 10, Zod, Octokit (`@octokit/app`) |
| AI Agent | Vercel AI SDK (`ai`, `@ai-sdk/openai`) |
| Frontend | Next.js 15 (App Router), React 19, semantic CSS design tokens (WCAG 2.2 AA) |
| Database | PostgreSQL 16 (Docker Compose locally), Drizzle ORM (`drizzle-orm`, `drizzle-kit`, `pg`) |
| Testing & Eval | Vitest 3 (94 unit tests), custom PR evaluation harness (`@reviewpilot/eval`) |
| Deployment | Docker (multi-stage Node 22 Alpine), Vercel (`apps/web`), Railway/Render (`apps/api`), Neon/Supabase (PostgreSQL) |

---

## API Overview (`apps/api`)

| Method & Path | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | Public | Liveness / container healthcheck |
| `POST /webhooks/github` | HMAC-SHA256 | Receives `pull_request` events, enforces daily repo quota, enqueues `pg-boss` job |
| `GET /api/auth/github` & `/callback` | OAuth + CSRF | GitHub OAuth sign-in setting `HttpOnly` signed session cookie |
| `GET /api/auth/me` & `POST /api/auth/logout` | Session | Current user profile & sign-out |
| `GET /api/reviews` & `GET /api/reviews/:id` | Session | Tenant-scoped review history (filterable by repo, status, date) & detail |
| `POST /api/reviews/:id/rerun` | Session | Enqueues a manual re-review (`forceRerun: true`) |
| `GET /api/repositories` & `POST /api/repositories/sync` | Session | Lists connected repos (auto-syncs from GitHub App installations when empty) |
| `DELETE /api/repositories/:id` | Session | Cascade-deletes stored repository settings, reviews, comments, and feedback |
| `GET` / `PUT /api/repositories/:id/settings` | Session | Reads/updates per-repo review rules validated with Zod |
| `GET /api/analytics` | Session | Aggregated KPIs, weekly trends, and per-category feedback metrics |

---

## Local Setup

### Prerequisites
- Node.js 22+
- `pnpm` 11+ (`corepack enable`)
- Docker & Docker Compose (for local PostgreSQL 16)
- A GitHub App (for OAuth login & PR webhooks) and an OpenAI API key

### 1. Install dependencies
```bash
pnpm install
```

### 2. Start PostgreSQL via Docker Compose
The included [`docker-compose.yml`](docker-compose.yml) runs `postgres:16-alpine` on host port **`5433`** (avoiding conflicts with any existing host PostgreSQL on `5432`):
```bash
docker compose up -d postgres
```

### 3. Configure environment variables
Copy `.env.example` to `.env` in the repository root and fill in your credentials:
```bash
cp .env.example .env
```

Required root `.env` values:
- `DATABASE_URL=postgresql://postgres:postgres@localhost:5433/reviewpilot`
- `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_PRIVATE_KEY` (single-line PEM with `\n`), `GITHUB_WEBHOOK_SECRET`
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`
- `AUTH_SECRET` (random string, ≥ 16 chars — e.g. `openssl rand -hex 32`)
- `OPENAI_API_KEY`, `OPENAI_MODEL` (default `gpt-4o-mini`)

Create `apps/web/.env.local` for frontend public URLs:
```env
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_API_URL=http://localhost:4000
NEXT_PUBLIC_GITHUB_APP_INSTALL_URL=https://github.com/apps/<your-app-slug>/installations/new
```

**GitHub App settings for local dev:**
- **Callback URL:** `http://localhost:4000/api/auth/github/callback`
- **Repository Permissions:** `Contents: Read-only`, `Pull requests: Read and write`, `Metadata: Read-only`
- **Subscribe to events:** `Pull request`, `Pull request review thread`
- **Webhook URL (for live local PR tests):** create a channel at `https://smee.io/new` and forward it locally:
  ```bash
  npx smee-client -u https://smee.io/<your-channel> -t http://localhost:4000/webhooks/github
  ```

### 4. Run database migrations
```bash
DATABASE_URL=postgresql://postgres:postgres@localhost:5433/reviewpilot pnpm db:migrate
```

### 5. Build, typecheck, and run tests
```bash
pnpm build
pnpm typecheck
pnpm test
```

### 6. Start services
- **API + Worker (`http://localhost:4000`):**
  ```bash
  node --env-file=.env apps/api/dist/start.js
  ```
- **Web Dashboard (`http://localhost:3000`):**
  ```bash
  pnpm --filter @reviewpilot/web dev
  ```

Open `http://localhost:3000`, sign in with GitHub on `/dashboard`, and visit `/dashboard/repositories` (auto-syncs your installed repositories from GitHub, or click **Sync from GitHub**).

---

## Agent Evaluation Methodology

Review quality is measured systematically in [`eval/`](eval/) rather than by ad-hoc spot checks (PRD Section 11):

- **Dataset ([`eval/dataset/cases.json`](eval/dataset/cases.json)):** 20 realistic TypeScript PR fixtures:
  - **14 seeded-issue PRs** across `security` (4), `bug` (4), `performance` (3), and `readability` (3).
  - **6 clean PRs** with zero expected issues to measure false-positive noise.
- **Scorer ([`eval/src/scorer.ts`](eval/src/scorer.ts)):** Performs 1-to-1 greedy matching by `filePath`, overlapping `lineRange` (`±3` lines tolerance), and `category`/keyword match. Computes **Recall**, **Precision**, **False Positive Rate (FPR)**, **Clean-PR False Positives**, **Avg Comments/PR**, **Avg Latency**, and **Avg Tokens**.
- **Runner ([`eval/src/runner.ts`](eval/src/runner.ts)):** Supports both a deterministic offline baseline mode (for CI) and a pluggable `EvalPredictor` hook for benchmarking live LLM prompt/model variants.

### Run Evaluation Locally
```bash
pnpm --filter @reviewpilot/eval test
pnpm --filter @reviewpilot/eval build
node eval/dist/runner.js
```

### Baseline Report ([`eval/reports/baseline.md`](eval/reports/baseline.md))

| Run | Model | Prompt | Mode | Recall | Precision | FPR | Clean-PR FPs | Avg Comments/PR | Avg Latency | Avg Tokens |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| offline-heuristic-baseline | deterministic-rules | v1 | offline-baseline | 92.9% | 100.0% | 0.0% | 0 (0/6) | 0.65 | 1ms | 0 |

---

## Project Documentation & Status

- **Product Requirements:** [`docs/PRD.md`](docs/PRD.md)
- **Implementation Plan & Task List:** [`tasks/plan.md`](tasks/plan.md) & [`tasks/todo.md`](tasks/todo.md)
- **Deployment & Rollback Guide:** [`docs/deployment.md`](docs/deployment.md)
- **Evaluation Baseline:** [`eval/reports/baseline.md`](eval/reports/baseline.md)
- **Current Status:** All 22 MVP tasks implemented and verified (`pnpm build`, `pnpm typecheck`, and `94/94` Vitest unit tests passing; local Docker PostgreSQL, GitHub OAuth login, and GitHub App repository sync verified end-to-end).
