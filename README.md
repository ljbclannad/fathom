<p align="center">
  <img src="./frontend/public/mascot/fathom-radar.png" alt="Fathom Mascot" width="144" />
</p>

<h1 align="center">Fathom</h1>

<p align="center"><strong>Signal, verified. Feeds, distilled.</strong></p>

> A self-hosted AI-powered RSS reader & developer signal platform — subscribe to engineering blogs, GitHub releases, Agent Skills, and Show HN via Auto-Probe or OPML 2.0; triage fast with unread counters and keyboard shortcuts; statically audit `SKILL.md` security risks; ask grounded AI questions; and deliver Daily Digests to Feishu, Slack, Discord, or custom webhooks.
>
> **中文简介**：Fathom 是一款面向 AI 与软件工程师的自托管 AI RSS 阅读器与技术情报工作台。支持博客地址自动探测 RSS/Atom、OPML 2.0 导入导出、未读统计与批量已读、紧凑/卡片双视图及键盘快捷键（`j/k/o/m/b//?`）、Agent Skill（`SKILL.md`）确定性安全扫描、文章 AI 问答、每日简报生成与飞书/Slack/Discord/Webhook 推送，并内置公开只读 + 管理员鉴权与低成本混合云部署方案。

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare%20Workers-Hono%20%2B%20Static%20Assets-F38020?logo=cloudflareworkers&logoColor=white)](./worker/wrangler.toml)
[![Java 21](https://img.shields.io/badge/Java-21%20Virtual%20Threads-orange?logo=openjdk)](https://openjdk.org/projects/jdk/21/)
[![Spring Boot 3](https://img.shields.io/badge/Spring%20Boot-3.4-6DB33F?logo=springboot)](https://spring.io/projects/spring-boot)
[![PostgreSQL 16 + pgvector](https://img.shields.io/badge/PostgreSQL-16%20%2B%20pgvector-336791?logo=postgresql)](https://github.com/pgvector/pgvector)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose%20Ready-2496ED?logo=docker)](./docker-compose.yml)
[![Architecture Spec](https://img.shields.io/badge/Docs-SPEC.md-blue)](./SPEC.md)

---

## Why Fathom?

Traditional RSS readers drown you in unread counts with zero verification, while social feeds amplify hype demos and unvetted **Agent Skills (`SKILL.md`)**. Fathom combines the calm speed of a classic power-user RSS reader with deterministic security auditing and structured AI synthesis—and runs out of the box with **zero LLM API keys required**.

---

## Key Features

### RSS Reader & Feed Management
- **Smart Blog URL Auto-Probe**: Paste any blog homepage or feed URL (e.g., `https://simonwillison.net`); Fathom parses `<link rel="alternate">` tags and common feed paths, previews the latest entries, and subscribes in one click (`POST /api/sources/probe`).
- **OPML 2.0 Import & Export**: Migrate effortlessly from Feedly, Inoreader, or NetNewsWire with automatic duplicate skipping (`POST /api/sources/opml/import`) and one-click OPML backup (`GET /api/sources/opml/export`).
- **Sidebar Unread Stats & Batch Mark-Read**: Real-time unread counters across all signals, Starter Packs, and individual feeds (`GET /api/stats/summary`), plus scoped batch mark-read (`POST /api/items/mark-read`) and optional auto-mark-read on open.
- **Compact & Card Views + Keyboard Shortcuts**: Switch seamlessly between high-density RSS rows and rich signal cards; triage hands-free with `j` / `k` (next/prev), `o` / `Enter` (open), `m` (toggle read), `b` (bookmark), `/` (search), and `?` (shortcuts help).
- **Curated AI-Filtered RSS 2.0 Output (`GET /api/feed.xml`)**: Export Fathom's AI-verified high-signal stream into any external RSS reader (supports `?pack=`, `?minScore=75`, and `?limit=30`, excluding `skip` noise).
- **Installable Mobile PWA**: Install Fathom to your home screen on iOS, Android, or desktop (`manifest.webmanifest` + Service Worker app-shell caching) with mobile-friendly collapsible filters and quick AI presets.

### AI Verification, Skill Security & Digests
- **Deterministic Skill & Security Scanner**: Prompt-injection-proof static rule engine inspecting `SKILL.md` and raw content for pipe-to-shell RCE (`curl | sh`, `wget | bash`), credential/env exfiltration, destructive `rm -rf`, obfuscated Base64 execution, and prompt-injection overrides.
- **AI Verification Scorecard (+ Zero-Key Fallback)**: Connects to any OpenAI-compatible `/chat/completions` endpoint (**OpenAI, DeepSeek, OpenRouter, Gemini OpenAI endpoint, or local Ollama**) for structured `must_read` / `skim` / `skip` verdicts and 0–100 scores—falling back seamlessly to a deterministic heuristic analyzer when `FATHOM_LLM_API_KEY` is blank.
- **Grounded Article & Repo Q&A**: Ask follow-up questions inside any item's reader panel (`POST /api/items/{id}/ask`), grounded in captured content, metadata, and `SKILL.md` (with deterministic extractive fallback when no LLM key is configured).
- **Daily Digest & Multi-Channel Webhook Push**: Synthesize 24h or 7d editorial briefings (`GET /api/digests`, `POST /api/digests/generate`, plus optional cron scheduling) and push to **Feishu, Slack, Discord, or Generic JSON webhooks** with one-click test delivery (`/api/webhooks`).
- **Multi-User GitHub OAuth + Admin Auth**: Visitors can browse feeds, scorecards, and daily digests freely in read-only mode; signing in with **GitHub OAuth** unlocks per-user cloud bookmarks, read/unread state, Markdown notes, and private library export; Admin-only operations (sources, sync, URL ingest, AI Q&A, digest generation, and `/api/webhooks`) require either an allowlisted GitHub admin login (`FATHOM_ADMIN_GITHUB_LOGINS`) or Admin password login (`POST /api/auth/login`).

---

## Built-in Starter Packs

Out of the box (`FATHOM_SEED_DEMO=true`), Fathom seeds three curated Starter Packs and realistic sample signals + a sample Daily Digest:

| Starter Pack (`pack_code`) | Focus |
|---|---|
| **AI Agent / Skill / Harness** (`ai_agent`) | Coding agents, portable `SKILL.md` modules, MCP servers, and official releases (`claude-code`, `skills`, `OpenHands`, `codex`, `cline`, `langgraph`). |
| **AI Engineering** (`ai_engineering`) | Curated engineering blogs (Simon Willison, Lil'Log, Hamel Husain, Eugene Yan, Chip Huyen, Latent Space) and high-signal Hacker News threads. |
| **Show HN & OSS Design** (`oss_design`) | Show HN developer launches and fast-growing open-source developer tools. |

---

## Quick Start

### Option A: One-Command Self-Host with Docker Compose (Recommended)

Prerequisites: Docker Desktop / Docker Engine with Docker Compose v2+.

```bash
# 1. Clone the repository
git clone https://github.com/ljbclannad/fathom.git && cd fathom

# 2. Create your environment file (works out of the box with zero LLM keys)
cp .env.example .env

# 3. Build and start Postgres (pgvector), Spring Boot backend, and Nginx frontend
docker compose up -d --build
```

Once running:
- **Web UI**: [http://localhost:3000](http://localhost:3000) (change via `FATHOM_PORT` in `.env`)
- **Backend API**: [http://localhost:8080/api](http://localhost:8080/api)
- **Swagger / OpenAPI**: [http://localhost:3000/swagger-ui.html](http://localhost:3000/swagger-ui.html)
- **Default Admin Password**: `fathom-admin` (set `FATHOM_ADMIN_PASSWORD` and `FATHOM_AUTH_JWT_SECRET` in `.env` before exposing publicly)

---

### Option B: Local Development (Backend + Frontend)

Prerequisites: **Java 21**, **Maven 3.6.3+ / 3.9+**, **Node.js 22+**, and **PostgreSQL 16 (with `pgvector`)**.

1. **Start PostgreSQL only** (or point `SPRING_DATASOURCE_*` at Neon / Supabase):
   ```bash
   docker compose up -d postgres
   ```

2. **Start the Spring Boot Backend** (ensure JDK 21 is active):
   ```bash
   cd backend
   # macOS with multiple JDKs: export JAVA_HOME=$(/usr/libexec/java_home -v 21)
   mvn spring-boot:run
   ```

3. **Start the Vite Frontend**:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Open [http://localhost:5173](http://localhost:5173) (Vite automatically proxies `/api` to `http://localhost:8080`).

---

## Cloud Deployment

### #1 Recommended: Cloudflare Workers + Static Assets + Neon ($0 Free, No Credit Card, Always-On, Single Origin)

Deploy the entire Fathom full-stack app (React SPA + `/api/*` Hono backend + 30-minute Cron feed collector) as a **single-origin Cloudflare Worker** backed by **Neon PostgreSQL 16** — **$0/month, no credit card required, zero cold sleep, zero CORS headaches**:

```text
[Visitor Browser]
       │  (Single Origin: https://fathom.<subdomain>.workers.dev)
       ▼
[Cloudflare Worker: worker/src/index.ts]
  ├── /*       ──▶ Workers Static Assets (frontend/dist SPA + /mascot/*)
  ├── /api/*   ──▶ Hono REST API (Web Crypto JWT + GitHub OAuth + Security Scanner + LLM Q&A)
  └── Cron */30 ──▶ Automated batch feed collection & verification
                        │
                        ▼  (@neondatabase/serverless over HTTPS)
            [Neon Free PostgreSQL 16 (Flyway V1~V6 Schema)]
```

#### Deploy via Cloudflare Dashboard (Git Integration — Zero Local CLI Needed)

1. **Create a Neon PostgreSQL database** (if not already provisioned):
   - Create a free project on [Neon](https://neon.tech) and copy the standard PostgreSQL connection string (`postgresql://<user>:<password>@<host>/<db>?sslmode=require`).
   - Run the Flyway schema (`backend/src/main/resources/db/migration/V1..V6`) once against Neon (e.g. via local Spring Boot or `psql`) so tables and the 54 starter sources exist.
2. **Connect this Git repo in Cloudflare Dashboard**:
   - Open **Cloudflare Dashboard → Compute (Workers) → Workers & Pages → Create → Workers → Connect to Git** and select `ljbclannad/fathom` (`main` branch).
   - Fill in the exact **Build Configuration** fields:

| Cloudflare Workers Build Setting | Exact Value |
|---|---|
| **Project / Worker name** | `fathom` (matches [`worker/wrangler.toml`](./worker/wrangler.toml)) |
| **Production branch** | `main` |
| **Root directory** | `worker` |
| **Build command** | `npm ci && npm run build:frontend` |
| **Deploy command** | `npx wrangler deploy` |

3. **Add Variables & Secrets in Cloudflare Workers Settings**:
   - After creating the Worker, go to **Worker → Settings → Variables and Secrets → Add**.
   - **Important (Use `Type = Secret` for sensitive values)**: Always add sensitive variables — `DATABASE_URL`, `FATHOM_ADMIN_PASSWORD`, `FATHOM_AUTH_JWT_SECRET`, `FATHOM_LLM_API_KEY`, and `FATHOM_GITHUB_OAUTH_CLIENT_SECRET` (plus `FATHOM_GITHUB_TOKEN` if used) — with **Type = Secret** so they are encrypted at rest and never exposed in plaintext.
     - **Required Secrets (`Type = Secret`)**:
       - `DATABASE_URL` — Neon connection string (`postgresql://user:pass@ep-xxx-pooler.<region>.aws.neon.tech/neondb?sslmode=require`)
       - `FATHOM_ADMIN_PASSWORD` — strong admin password for `POST /api/auth/login`
       - `FATHOM_AUTH_JWT_SECRET` — random 32+ character string for HS256 JWT & OAuth state signing
     - **Optional AI / GitHub / OAuth Variables**:
       - `FATHOM_LLM_API_KEY` (**Type = Secret**) — OpenAI / DeepSeek / OpenRouter API key (leave unset for built-in heuristic fallback)
       - `FATHOM_GITHUB_TOKEN` (**Type = Secret**) — GitHub PAT to raise collector rate limits from 60 to 5,000 req/hr
       - `FATHOM_GITHUB_OAUTH_CLIENT_ID` (Text) & `FATHOM_GITHUB_OAUTH_CLIENT_SECRET` (**Type = Secret**) — enables multi-user GitHub OAuth sign-in
       - `FATHOM_ADMIN_GITHUB_LOGINS` (Text) — comma-separated GitHub usernames promoted to `ADMIN`
       - `FATHOM_GITHUB_OAUTH_CALLBACK_URL` (Text) — `https://<your-worker-domain>/api/auth/github/callback` (defaults automatically to `<request-origin>/api/auth/github/callback`)
       - `FATHOM_FRONTEND_BASE_URL` (Text) — `https://<your-worker-domain>` (defaults automatically to `<request-origin>`)
   - Non-secret defaults (`FATHOM_LLM_BASE_URL`, `FATHOM_LLM_MODEL`, `FATHOM_DIGEST_HOURS`, `FATHOM_CRON_BATCH_SIZE`), `keep_vars = true` (preserving Dashboard Text variables across Cloudflare Git Build deploys), and the 30-minute Cron Trigger (`*/30 * * * *`) are already declared in [`worker/wrangler.toml`](./worker/wrangler.toml).
4. **Verify Live Deployment**:
   - Open `https://<your-worker-domain>/` (SPA loads immediately), `https://<your-worker-domain>/api/health` (`status: "UP"`, `storageBackend: "cloudflare-workers-neon"`), and `https://<your-worker-domain>/api/sources`.

#### Optional: Local Worker Development & Manual CLI Deploy

```bash
# 1. Build frontend assets
cd frontend && npm ci && npm run build

# 2. Configure local worker secrets (gitignored) and run Wrangler locally
cd ../worker
cp .dev.vars.example .dev.vars   # fill in DATABASE_URL, FATHOM_ADMIN_PASSWORD, FATHOM_AUTH_JWT_SECRET
npm ci
npm run dev                      # serves SPA + /api/* on http://localhost:8787

# 3. Or deploy directly from CLI
npx wrangler secret put DATABASE_URL
npx wrangler secret put FATHOM_ADMIN_PASSWORD
npx wrangler secret put FATHOM_AUTH_JWT_SECRET
npm run deploy
```

---

### Option C: Alternative $0 Free Cloud Deployment (Hugging Face Spaces + Cloudflare Pages + Neon + GitHub Actions)

Deploy Fathom to the cloud for **$0/month (no credit card required)** using **Hugging Face Spaces (Docker SDK, Free 2 vCPU / 16GB RAM)**, Cloudflare Pages, Neon PostgreSQL, and GitHub Actions:

```text
[Visitor Browser]
       │
       ▼
[Cloudflare Pages]  ──(VITE_API_BASE_URL=https://<hf-user>-<space-name>.hf.space/api)──▶  [Hugging Face Space]
  (Static SPA)                                                                               (Docker, 2 vCPU / 16GB RAM)
                                                                                                       │
[GitHub Actions Cron]  ──(every 2h: wake /api/health → login → /api/sources/fetch-now)─────────────────┘
                                                                                                       ▼
                                                                                           [Neon Free PostgreSQL 16]
```

1. **Create a Public Docker Space on Hugging Face**:
   - Open [huggingface.co/new-space](https://huggingface.co/new-space), pick a Space name (e.g. `fathom-backend`), choose **Space SDK: Docker → Blank**, **Hardware: CPU basic (2 vCPU · 16GB RAM · Free)**, and set **Visibility: Public**.
2. **Add Neon DB, Admin & Optional LLM Secrets in HF Space Settings**:
   - Create a free PostgreSQL 16 project on [Neon](https://neon.tech) and copy the JDBC URL (`jdbc:postgresql://<endpoint>/<db>?sslmode=require`), username, and password.
   - In your Space, open **Settings → Variables and secrets** and add:
     - **Required Secrets**: `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD`, `FATHOM_ADMIN_PASSWORD`, `FATHOM_AUTH_JWT_SECRET` (32+ random chars).
     - **Optional AI / GitHub Secrets**: `FATHOM_LLM_BASE_URL`, `FATHOM_LLM_API_KEY`, `FATHOM_LLM_MODEL`, `FATHOM_GITHUB_TOKEN`, and GitHub OAuth variables (`FATHOM_GITHUB_OAUTH_CLIENT_ID`, `FATHOM_GITHUB_OAUTH_CLIENT_SECRET`, `FATHOM_GITHUB_OAUTH_CALLBACK_URL`, `FATHOM_ADMIN_GITHUB_LOGINS`).
3. **Configure GitHub Secrets & Trigger Auto-Deploy (`.github/workflows/deploy-hf-space.yml`)**:
   - In your GitHub repo **Settings → Secrets and variables → Actions**, add:
     - `HF_TOKEN`: a Hugging Face access token with **Write** permission (`https://huggingface.co/settings/tokens`)
     - `HF_SPACE_ID`: `<your-hf-name>/<space-name>` (e.g. `ljbclannad/fathom-backend`)
   - Go to **Actions → `Deploy to Hugging Face Space` → Run workflow** (future pushes to `main` touching `backend/**` or `hf-space/**` deploy automatically; until both secrets are configured, the workflow exits cleanly with `exit 0`).
   - Once the Space finishes building [`hf-space/Dockerfile`](./hf-space/Dockerfile), your live backend URL is `https://<hf-user>-<space-name>.hf.space` (verify via `/api/health`).
4. **Deploy Frontend to Cloudflare Pages (Free Tier)**:
   - In [Cloudflare Pages](https://pages.cloudflare.com), connect this repository with:
     - **Root directory**: `frontend`
     - **Build command**: `npm run build`
     - **Build output directory**: `dist`
     - **Environment variable**: `VITE_API_BASE_URL=https://<hf-user>-<space-name>.hf.space/api`
   - Cloudflare Pages serves `index.html` automatically for unmatched routes (native SPA fallback when no `404.html` is present), so client-side routes (`/items/:id`, `/sources`, `/digest`, `/library`) reload cleanly without a `_redirects` file.
   - Backfill your assigned `https://<project>.pages.dev` URL into your HF Space **Settings → Variables and secrets** as `FATHOM_CORS_ALLOWED_ORIGINS` and `FATHOM_FRONTEND_BASE_URL` (if using GitHub OAuth, also set your OAuth App callback URL and `FATHOM_GITHUB_OAUTH_CALLBACK_URL` to `https://<hf-user>-<space-name>.hf.space/api/auth/github/callback`).
5. **Optional Keep-Warm & Automated Refresh — GitHub Actions (`.github/workflows/scheduled-fetch.yml`)**:
   - Free Hugging Face Spaces sleep after 48 hours of inactivity. Add two GitHub Repository Secrets under **Settings → Secrets and variables → Actions** so [`scheduled-fetch.yml`](./.github/workflows/scheduled-fetch.yml) runs every 2 hours to refresh feeds and keep the Space warm indefinitely:
     - `FATHOM_BACKEND_URL`: `https://<hf-user>-<space-name>.hf.space` (no trailing slash)
     - `FATHOM_ADMIN_PASSWORD`: matches `FATHOM_ADMIN_PASSWORD` in your Space settings
   - Until both secrets are configured, the workflow exits cleanly (`exit 0`) without noisy failure alerts.

#### Alternative Backend Host: Render Blueprint (`render.yaml`)

Prefer Render instead of Hugging Face Spaces? Connect this repository in [Render](https://render.com) via **New → Blueprint**—Render automatically detects [`render.yaml`](./render.yaml) (`plan: free`, `healthCheckPath: /api/health`, `JAVA_OPTS=-Xms128m -Xmx320m -XX:+UseSerialGC`, and dynamic `$PORT` binding). Fill in the same Neon/Admin/CORS/OAuth `sync: false` environment variables, point Cloudflare Pages `VITE_API_BASE_URL` and GitHub Secret `FATHOM_BACKEND_URL` at `https://<your-render-service>.onrender.com`, and optionally enable `scheduled-fetch.yml` to wake the Render free instance every 2 hours.

---

### Option D: Self-Hosted Hybrid Cloud (Neon / Supabase + Cloudflare Pages + Tunnel + R2)

Run Fathom as a fast public read-only showcase with near-zero cost:

```text
[Visitor Browser]
       │
       ▼
[Cloudflare Pages]  ──(VITE_API_BASE_URL=https://api.yourdomain.com/api)──▶  [Cloudflare Tunnel]
  (Static SPA)                                                                       │
                                                                                     ▼
                                                                           [Fathom Backend Container]
                                                                              ├──▶ [Neon / Supabase Postgres (pgvector)]
                                                                              └──▶ [Cloudflare R2 (Optional Snapshots)]
```

1. **Database — Neon or Supabase**:
   - Create a PostgreSQL 16 database and set `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, and `SPRING_DATASOURCE_PASSWORD` in `.env` (SSL examples in [.env.example](./.env.example)).
2. **Optional Object Storage — Cloudflare R2**:
   - Set `FATHOM_R2_ENABLED=true` along with `FATHOM_R2_ENDPOINT`, `FATHOM_R2_BUCKET`, `FATHOM_R2_ACCESS_KEY`, and `FATHOM_R2_SECRET_KEY`.
3. **Backend + Cloudflare Tunnel**:
   - Set a strong `FATHOM_ADMIN_PASSWORD`, `FATHOM_AUTH_JWT_SECRET`, and include your Pages URL in `FATHOM_CORS_ALLOWED_ORIGINS` (e.g. `https://fathom.pages.dev`).
   - Run the backend container (`JAVA_OPTS=-Xms256m -Xmx512m` fits cleanly in 768 MB RAM):
     ```bash
     docker compose up -d --build --no-deps backend
     ```
   - Point `cloudflared` from `https://api.yourdomain.com` → `http://localhost:8080`.
4. **Frontend — Cloudflare Pages**:
   - **Root directory**: `frontend` | **Build command**: `npm run build` | **Output directory**: `dist`
   - **Environment variable**: `VITE_API_BASE_URL=https://api.yourdomain.com/api`

---

### GitHub OAuth Setup (Multi-User Bookmarks & Notes)

Enable one-click GitHub login so every reader gets isolated cloud bookmarks, read progress, and Markdown notes:

1. **Create a GitHub OAuth App**: Open GitHub **Settings → Developer settings → OAuth Apps → New OAuth App**, set **Homepage URL** to your frontend URL (e.g. `http://localhost:3000` or `https://fathom.yourdomain.com`), and set **Authorization callback URL** to `<domain>/api/auth/github/callback` (e.g. `http://localhost:3000/api/auth/github/callback` or `https://api.fathom.yourdomain.com/api/auth/github/callback`).
2. **Configure `.env`**: Copy the **Client ID** and generated **Client Secret** into `.env`:
   ```env
   FATHOM_GITHUB_OAUTH_CLIENT_ID=Ov23li...
   FATHOM_GITHUB_OAUTH_CLIENT_SECRET=your-client-secret
   FATHOM_GITHUB_OAUTH_CALLBACK_URL=http://localhost:3000/api/auth/github/callback
   FATHOM_FRONTEND_BASE_URL=http://localhost:3000
   FATHOM_ADMIN_GITHUB_LOGINS=your-github-username
   ```
3. **Restart / Rebuild**: Run `docker compose up -d --build` (or restart the Spring Boot backend). The login dialog will automatically activate **Continue with GitHub**, while keeping Admin password login available underneath.

---

## Configuration Reference

All runtime variables and provider presets are documented in [`.env.example`](./.env.example):

| Variable | Default | Description |
|---|---|---|
| `FATHOM_PORT` | `3000` | Host port mapped to Nginx frontend (`:80`) |
| `SPRING_DATASOURCE_URL` | `jdbc:postgresql://postgres:5432/fathom` | PostgreSQL JDBC URL (works with local Docker, Neon, or Supabase) |
| `FATHOM_ADMIN_PASSWORD` | `fathom-admin` | Password unlocking admin mutations (`POST /api/auth/login`) |
| `FATHOM_AUTH_JWT_SECRET` | *(dev default)* | Secret signing HS256 JWT tokens & OAuth state (set a 32+ char value in prod) |
| `FATHOM_GITHUB_OAUTH_CLIENT_ID` | *(empty)* | GitHub OAuth App Client ID (enables multi-user GitHub login when paired with secret) |
| `FATHOM_GITHUB_OAUTH_CLIENT_SECRET` | *(empty)* | GitHub OAuth App Client Secret |
| `FATHOM_GITHUB_OAUTH_CALLBACK_URL` | `http://localhost:3000/api/auth/github/callback` | GitHub OAuth callback URL matching your OAuth App settings |
| `FATHOM_ADMIN_GITHUB_LOGINS` | *(empty)* | Comma-separated GitHub usernames automatically granted `ADMIN` role |
| `FATHOM_FRONTEND_BASE_URL` | `http://localhost:3000` | Frontend origin where OAuth callback redirects with `#auth_token=...` |
| `FATHOM_CORS_ALLOWED_ORIGINS` | `http://localhost:3000,...` | Comma-separated allowed browser origins (add Cloudflare Pages domain) |
| `FATHOM_LLM_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible API base URL (OpenAI / DeepSeek / OpenRouter / Ollama) |
| `FATHOM_LLM_API_KEY` | *(empty)* | API key; leave empty for built-in deterministic fallback analyzer & Q&A |
| `FATHOM_LLM_MODEL` | `gpt-4o-mini` | Target model ID |
| `FATHOM_GITHUB_TOKEN` | *(empty)* | Optional GitHub PAT for higher API rate limits |
| `FATHOM_SEED_DEMO` | `true` | Seed Starter Packs, sample items, and a sample Daily Digest on first boot |
| `FATHOM_SCHEDULER_ENABLED` | `true` | Enable scheduled background feed collection (`FATHOM_SCHEDULER_CRON`) |
| `FATHOM_DIGEST_ENABLED` | `false` | Enable scheduled daily digest generation (`FATHOM_DIGEST_CRON`, `FATHOM_DIGEST_HOURS`, `FATHOM_DIGEST_AUTO_PUSH`) |
| `FATHOM_R2_ENABLED` | `false` | Enable optional Cloudflare R2 object storage for snapshots & exports |
| `VITE_API_BASE_URL` | `/api` | Frontend API base URL (override for Cloudflare Pages) |

---

## Documentation & Future Roadmap

- **[SPEC.md](./SPEC.md)** — Complete architecture specification, Flyway database schema (`sources`, `items`, `item_analyses`, `user_notes`, `daily_digests`, `webhooks`, plus future `study_sessions`), API contract, deterministic security scanner rules, and **Future Roadmap** (interactive Source Code Study Workbench, `pgvector` semantic search, and MCP server export).
