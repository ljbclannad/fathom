# Fathom

**Signal, verified. Code, fathomed.**

> A self-hosted technical intelligence & code deep-dive workbench for AI engineers — curate high-signal feeds, statically scan Agent Skills for security risks, verify hype vs. engineering substance, and distill durable study notes.
>
> **中文简介**：Fathom 是一款面向 AI 工程师的自托管技术情报与代码深潜工作台。通过「发现（Discover）→ 深潜（Deep Dive）→ 沉淀（Distill）」闭环，聚合高质量开源与 AI 工程情报，对 Agent Skill 执行确定性安全扫描与 AI 信号评分，并支持公开只读展示 + 管理员鉴权模式及低成本混合云部署。

[![Java 21](https://img.shields.io/badge/Java-21%20Virtual%20Threads-orange?logo=openjdk)](https://openjdk.org/projects/jdk/21/)
[![Spring Boot 3](https://img.shields.io/badge/Spring%20Boot-3.x-6DB33F?logo=springboot)](https://spring.io/projects/spring-boot)
[![PostgreSQL 16 + pgvector](https://img.shields.io/badge/PostgreSQL-16%20%2B%20pgvector-336791?logo=postgresql)](https://github.com/pgvector/pgvector)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose%20Ready-2496ED?logo=docker)](./docker-compose.yml)
[![Architecture Spec](https://img.shields.io/badge/Docs-SPEC.md-blue)](./SPEC.md)

---

## Why Fathom?

Keeping up with AI agents, open-source tooling, and systems engineering has two painful failure modes:

1. **High noise, zero verification**: Social feeds amplify hype demos and copy-pasted wrappers. Worse, **Agent Skills (`SKILL.md`, CLI hooks, MCP servers)** can carry hidden shell exfiltration or prompt-injection payloads.
2. **Bookmarks without depth**: Saving links doesn't build engineering mastery. You need a calm workbench to track where a signal came from, scrutinize its technical merit, and distill lasting notes.

Fathom solves this with a focused **Discover → Deep Dive → Distill** workflow—and ships ready to run locally with zero API keys or deploy publicly in minutes.

---

## Built-in Starter Packs

Out of the box (`FATHOM_SEED_DEMO=true`), Fathom seeds three opinionated Starter Packs:

| Starter Pack | Focus |
|---|---|
| **AI Agent / Skill / Harness** | Autonomous coding agents, skill specs (`SKILL.md`), tool harnesses, MCP ecosystems, and agent orchestration patterns. |
| **AI Engineering** | Context engineering, evals, structured outputs, inference optimization, retrieval architectures, and production LLM systems. |
| **Show HN & OSS Design** | High-craft open-source launches, systems architecture deep dives, and notable Show HN engineering builds. |

---

## Key Features

- **Provenance Tracking & Deduplication**: Every ingested item records its origin feed, canonical URL, upstream metadata, and fetch timestamps so you always know *where* a signal came from.
- **Deterministic Skill Security Scanner**: Static, prompt-injection-proof rule engine that inspects `SKILL.md` and code snippets for pipe-to-shell execution (`curl | sh`), secret/env exfiltration, prompt-injection directives, and destructive filesystem commands before you ever run a skill.
- **AI Verification Scorecard (+ Zero-Key Fallback)**: Connects to any OpenAI-compatible endpoint (**DeepSeek, OpenAI, OpenRouter, or local Ollama**) to score novelty, engineering rigor, reproducibility, and hype-vs-substance. If `FATHOM_LLM_API_KEY` is left empty, Fathom automatically uses its built-in deterministic fallback analyzer.
- **Public Read-Only + Admin Mode**: Share your curated Fathom instance publicly as a fast read-only portfolio/knowledge feed; unlock source management, manual sync, re-analysis, and note editing with `FATHOM_ADMIN_PASSWORD`.
- **Phase 2 Ready**: Built on `pgvector`-enabled PostgreSQL 16 and SSE-ready Nginx proxying for upcoming Git repo indexing, interactive Mermaid architecture maps, `file:line`-cited study assistants, and MCP server export. See [SPEC.md](./SPEC.md) for the full technical design.

---

## Quick Start

### Option A: One-Command Self-Host with Docker Compose (Recommended)

Prerequisites: Docker Desktop / Docker Engine with Docker Compose v2+.

```bash
# 1. Clone the repository
git clone <your-repo-url> fathom && cd fathom

# 2. Create your environment file (works out of the box with zero LLM keys)
cp .env.example .env

# 3. Build and start Postgres (pgvector), Spring Boot backend, and Nginx frontend
docker compose up -d --build
```

Once running:
- **Web UI**: [http://localhost:3000](http://localhost:3000) (change via `FATHOM_PORT` in `.env`)
- **Backend API**: [http://localhost:8080/api](http://localhost:8080/api)
- **Swagger / OpenAPI**: [http://localhost:3000/swagger-ui/index.html](http://localhost:3000/swagger-ui/index.html)
- **Default Admin Password**: `fathom-admin` (set `FATHOM_ADMIN_PASSWORD` in `.env` before exposing publicly)

---

### Option B: Local Development (Backend + Frontend)

Prerequisites: **Java 21**, **Maven 3.9+**, **Node.js 22+**, and **PostgreSQL 16 (with `pgvector`)**.

1. **Start PostgreSQL only** (or point to your own Postgres / Neon / Supabase instance):
   ```bash
   docker compose up -d postgres
   ```

2. **Start the Spring Boot Backend**:
   ```bash
   cd backend
   # Load variables from root .env if desired, or export directly:
   export SPRING_DATASOURCE_URL=jdbc:postgresql://localhost:5432/fathom
   export SPRING_DATASOURCE_USERNAME=fathom
   export SPRING_DATASOURCE_PASSWORD=fathom
   export FATHOM_ADMIN_PASSWORD=fathom-admin
   mvn spring-boot:run
   ```

3. **Start the Vite Frontend**:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

---

### Option C: Hybrid Cloud Deployment (Near-Zero Cost Production)

Run Fathom as a fast public read-only site with minimal operational overhead using **Managed Postgres + Cloudflare's Free Tier**:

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

1. **Database — Neon or Supabase (Free Tier, `pgvector` included)**:
   - Create a Postgres database on [Neon](https://neon.tech) or [Supabase](https://supabase.com) and enable the `vector` extension (`CREATE EXTENSION IF NOT EXISTS vector;`).
   - Copy the SSL JDBC connection string into `.env` (examples are pre-documented in [.env.example](./.env.example)):
     ```dotenv
     SPRING_DATASOURCE_URL=jdbc:postgresql://<host>/<db>?sslmode=require
     SPRING_DATASOURCE_USERNAME=<user>
     SPRING_DATASOURCE_PASSWORD=<password>
     ```

2. **Optional Object Storage — Cloudflare R2**:
   - Create an R2 bucket (e.g., `fathom-snapshots`) and an R2 API token.
   - Set `FATHOM_R2_ENABLED=true` along with `FATHOM_R2_ENDPOINT`, `FATHOM_R2_BUCKET`, `FATHOM_R2_ACCESS_KEY`, and `FATHOM_R2_SECRET_KEY` in `.env`.

3. **Backend + Cloudflare Tunnel**:
   - Set a strong `FATHOM_ADMIN_PASSWORD`, `FATHOM_AUTH_JWT_SECRET`, and include your Pages origin in `FATHOM_CORS_ALLOWED_ORIGINS` (e.g. `https://fathom.pages.dev`).
   - Run the backend container on any lightweight VPS, homelab, or mini-PC (`JAVA_OPTS=-Xms256m -Xmx512m` fits comfortably in 768 MB RAM):
     ```bash
     docker compose up -d --build --no-deps backend
     ```
   - Expose port `8080` securely without opening firewall ports using `cloudflared` pointing `https://api.yourdomain.com` → `http://localhost:8080`.

4. **Frontend — Cloudflare Pages**:
   - Connect your GitHub repository in **Cloudflare Pages**.
   - **Root directory**: `frontend`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
   - **Environment variable**: `VITE_API_BASE_URL=https://api.yourdomain.com/api`

---

## Project Structure

```text
fathom/
├── backend/                # Java 21 + Spring Boot 3 + MyBatis-Plus + Flyway API
│   └── Dockerfile          # Multi-stage Maven -> Temurin 21 JRE image
├── frontend/               # React + Vite SPA
│   └── Dockerfile          # Multi-stage Node 22 -> Nginx 1.27 image
├── docker/
│   └── nginx.conf          # SPA routing, gzip, API & SSE-ready reverse proxy
├── docker-compose.yml      # Full-stack self-host orchestration (pgvector + backend + frontend)
├── .env.example            # Documented configuration template (Local / Neon / Supabase / LLM / R2)
├── SPEC.md                 # Architecture specification, schema & Phase 2 roadmap
└── README.md
```

---

## Configuration Reference

All runtime settings are documented with provider presets in [`.env.example`](./.env.example):

| Variable | Default | Description |
|---|---|---|
| `FATHOM_PORT` | `3000` | Host port mapped to Nginx frontend (`:80`) |
| `SPRING_DATASOURCE_URL` | `jdbc:postgresql://postgres:5432/fathom` | JDBC URL (override for Neon / Supabase with SSL) |
| `FATHOM_ADMIN_PASSWORD` | `fathom-admin` | Password unlocking admin mutations & curation (`POST /api/auth/login`) |
| `FATHOM_AUTH_JWT_SECRET` | *(dev default)* | Secret key signing Admin HS256 JWT tokens (set a strong value in prod) |
| `FATHOM_CORS_ALLOWED_ORIGINS` | `http://localhost:3000,...` | Comma-separated allowed browser origins (add Cloudflare Pages domain) |
| `FATHOM_LLM_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible API base URL (DeepSeek / OpenAI / OpenRouter / Ollama) |
| `FATHOM_LLM_API_KEY` | *(empty)* | API key; leave empty to use deterministic fallback analyzer |
| `FATHOM_LLM_MODEL` | `gpt-4o-mini` | Target model ID |
| `FATHOM_GITHUB_TOKEN` | *(empty)* | Optional GitHub PAT for higher API rate limits |
| `FATHOM_SEED_DEMO` | `true` | Seed the 3 Starter Packs & sample items on first boot |
| `FATHOM_R2_ENABLED` | `false` | Enable optional Cloudflare R2 object storage |
| `VITE_API_BASE_URL` | `/api` | Frontend API base URL (override for Cloudflare Pages) |

---

## Documentation & Roadmap

- **[SPEC.md](./SPEC.md)** — Full Phase 1 architecture, database schema (`sources`, `items`, `item_analyses`, `user_notes`, `study_sessions`), deterministic skill security scanner rules, and the **Phase 2 Roadmap** (Git repo indexing, interactive Mermaid architecture maps, guided reading roadmaps, `file:line`-cited SSE study assistant, `pgvector` semantic search, and MCP server export).
