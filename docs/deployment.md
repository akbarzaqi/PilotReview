# PilotReview Deployment Guide

**Purpose:** Repeatable production deployment, configuration, verification, and rollback procedures for PilotReview.
**Scope:** `apps/web` (Vercel), `apps/api` + embedded `pg-boss` worker (Railway or Render via `Dockerfile`), PostgreSQL (Neon or Supabase), and GitHub App / OAuth configuration.
**Authoritative Sources:** `Dockerfile`, `apps/api/src/start.ts`, `.env.example`, `packages/db/package.json`.

---

## 1. Deployment Topology

| Unit | Package | Target Platform | Runtime / Build |
| --- | --- | --- | --- |
| Web Dashboard & Landing | `@reviewpilot/web` (`apps/web`) | Vercel | Next.js 15 (`pnpm --filter @reviewpilot/web build`) |
| API Server + Agent Worker | `@reviewpilot/api` (`apps/api`) | Railway / Render | Multi-stage Node 22 Alpine container (`Dockerfile`) |
| Primary Database & Job Queue | `@reviewpilot/db` (`packages/db`) | Neon / Supabase | PostgreSQL 16+ (Drizzle migrations + `pg-boss` tables) |

> **Runtime Note:** `apps/api/dist/start.js` runs both the Fastify HTTP server (webhooks + dashboard API) and the `pg-boss` background review worker in a single process with graceful `SIGINT`/`SIGTERM` shutdown.

---

## 2. Database Provisioning & Migrations (Neon / Supabase)

1. Provision a PostgreSQL database on **Neon** or **Supabase** and copy the pooled or direct connection string (`DATABASE_URL` with SSL enabled, e.g. `?sslmode=require`).
2. Apply Drizzle schema migrations **before** promoting a new API revision:
   ```bash
   DATABASE_URL="postgresql://..." pnpm db:migrate
   ```
3. `pg-boss` automatically initializes its internal `pgboss` schema when `apps/api` starts.
4. Keep schema changes backward-compatible across rolling restarts (expand-before-contract) so an older API instance can still serve traffic if rollback is needed.

---

## 3. GitHub App & OAuth Configuration

### GitHub App (Webhooks + PR Reviews)
Create a GitHub App under **Settings → Developer settings → GitHub Apps**:
- **Webhook URL:** `https://<api-domain>/webhooks/github`
- **Webhook secret:** High-entropy secret matching `GITHUB_WEBHOOK_SECRET`
- **Repository permissions:**
  - `Contents`: Read-only
  - `Pull requests`: Read & write
  - `Metadata`: Read-only
- **Subscribe to events:**
  - `Pull request` (`opened`, `synchronize`, `reopened`)
  - `Installation` & `Installation repositories`
- Generate and download a **Private Key (`.pem`)** and record the **App ID** (`GITHUB_APP_ID`).

### GitHub OAuth (Dashboard Login)
Create an OAuth App (or use the GitHub App's OAuth credentials):
- **Homepage URL:** `https://<web-domain>`
- **Authorization callback URL:** `https://<api-domain>/api/auth/github/callback`
- Record `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

---

## 4. Environment Variables

Configure secrets strictly in each platform's secret manager — never bake secrets into the Docker image or commit `.env` files.

### Backend (`apps/api` on Railway / Render)

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string (Neon / Supabase) |
| `OPENAI_API_KEY` | Yes | LLM provider API key used by `@ai-sdk/openai` |
| `OPENAI_MODEL` | No | Model ID (default: `gpt-4o-mini`) |
| `GITHUB_APP_ID` | Yes | GitHub App numeric ID |
| `GITHUB_PRIVATE_KEY` | Yes | PEM private key (escaped `\n` supported by `start.ts`) |
| `GITHUB_WEBHOOK_SECRET` | Yes | HMAC-SHA256 webhook verification secret |
| `GITHUB_CLIENT_ID` | Yes | GitHub OAuth client ID |
| `GITHUB_CLIENT_SECRET` | Yes | GitHub OAuth client secret |
| `AUTH_SECRET` | Yes | Session signing secret (minimum 16 characters; use 32+ random bytes) |
| `API_PORT` | No | Listening port (default: `4000`) |
| `API_BASE_URL` | Yes | Public API origin (e.g. `https://api.pilotreview.example`) |
| `NEXT_PUBLIC_APP_URL` | Yes | Public web dashboard origin for CORS and OAuth redirects |
| `NODE_ENV` | Yes | Set to `production` (enables `Secure` session cookies) |
| `AGENT_MAX_STEPS` | No | Max LLM tool steps per review (default: `12`) |
| `AGENT_MAX_TOKENS_PER_REVIEW` | No | Token budget per review (default: `30000`) |
| `AGENT_MAX_COMMENTS_PER_PR` | No | Max inline comments per PR (default: `8`) |
| `DAILY_REVIEW_LIMIT_PER_REPO` | No | Daily UTC quota per repository (default: `20`) |

### Frontend (`apps/web` on Vercel)

| Variable | Required | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | Yes | Public Vercel URL (e.g. `https://pilotreview.example`) |
| `NEXT_PUBLIC_API_URL` | Yes | Public API URL (e.g. `https://api.pilotreview.example`) |
| `GITHUB_APP_SLUG` | No | GitHub App slug for install links |

---

## 5. Service Deployment

### Backend (`apps/api`) on Railway or Render
1. Connect the repository and select **Dockerfile** build mode using the root `Dockerfile`.
2. Set the healthcheck path to `/health` (container `HEALTHCHECK` also probes `GET /health`).
3. Configure all backend environment variables above.
4. Deploy and confirm logs show Fastify listening on `0.0.0.0:${API_PORT}` with no startup configuration errors.

### Frontend (`apps/web`) on Vercel
1. Import the monorepo in Vercel and set **Root Directory** to `apps/web`.
2. Build Command: `pnpm --filter @reviewpilot/web build` (Vercel auto-detects `pnpm` from `packageManager`).
3. Configure the frontend environment variables and deploy.

---

## 6. Post-Deployment Verification

Run these checks before declaring a release healthy:

1. **API Liveness:**
   ```bash
   curl -fsS https://<api-domain>/health
   # Expected: {"status":"ok","service":"pilotreview-api"}
   ```
2. **Webhook Signature Guard:** Confirm unsigned `POST /webhooks/github` returns `401`.
3. **OAuth Login Flow:** Visit `https://<web-domain>`, click Sign in with GitHub, verify redirect to `/dashboard`, and verify `/api/auth/me` returns `200`.
4. **End-to-End PR Review:** Open a test PR on an installed repository and verify:
   - Webhook delivery succeeds with `202 Accepted`.
   - Worker posts inline comments + 1 summary comment.
   - Review appears in the dashboard with `completed` status and token telemetry.

---

## 7. Rollback & Recovery

- **Application Rollback (Zero-Schema-Break):**
  - **Vercel (`apps/web`):** Promote the previous known-good deployment in the Vercel dashboard (instant edge cutover).
  - **Railway / Render (`apps/api`):** Redeploy or roll back to the previous immutable container image/revision. `SIGTERM` triggers graceful Fastify close, `pg-boss` worker drain, and PostgreSQL pool shutdown.
- **Database Rollback vs. Forward Recovery:**
  - Do **not** blindly drop columns or tables on a failed deploy. If a migration is additive, leave the schema in place and roll back only the application revision.
  - For irreversible data changes, pause webhook processing (or temporarily disable the worker), restore from a Neon/Supabase point-in-time snapshot if required, or ship a forward-fix migration.
