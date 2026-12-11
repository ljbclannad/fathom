# Fathom — Architecture & Technical Specification

> **Signal, verified. Feeds, distilled.**
>
> Fathom is a self-hosted AI-powered RSS reader and developer signal workbench. It combines fast, keyboard-driven feed reading (OPML 2.0, Auto-Probe RSS discovery, unread counters, batch mark-read) with deterministic Agent Skill security scanning, structured AI verification, grounded article Q&A, and Daily Digest webhook delivery.

---

## 1. Product Positioning & Core Loop

Most feeds optimize for engagement rather than engineering truth, while plain RSS readers leave users drowning in unread lists without verification. Worse, **Agent Skills (`SKILL.md`, CLI wrappers, MCP manifests)** can conceal remote shell execution or prompt-injection payloads.

Fathom closes that gap with a focused three-stage workflow:

```mermaid
flowchart LR
    D["1. Subscribe & Collect\nStarter Packs · Blog Auto-Probe\nOPML 2.0 · GitHub · HN · RSS/Atom"]
    V["2. Verify & Read\nDeterministic Skill Security Scan\nAI Scorecard · Grounded Q&A\nCompact/Card + Shortcuts"]
    K["3. Distill & Push\nBookmarks & Markdown Notes\nDaily Digests\nFeishu · Slack · Discord · Webhook"]

    D --> V --> K
    K -. "Refine feeds & packs" .-> D
```

---

## 2. System Architecture

### 2.1 Topology

```mermaid
flowchart TB
    Browser["Web Browser / SPA\n(React + Vite + TanStack Query)"]
    Nginx["Nginx Reverse Proxy\n(or Cloudflare Pages + Tunnel)"]
    API["Spring Boot 3.4 Backend\nJava 21 Virtual Threads\nMyBatis-Plus · Flyway"]
    PG[("PostgreSQL 16\n+ pgvector")]
    LLM["OpenAI-Compatible LLM\n(OpenAI / DeepSeek / OpenRouter / Ollama)\n+ Deterministic Fallback"]
    R2[("Cloudflare R2\n(Optional S3 Storage)")]
    Hooks["Webhook Targets\nFeishu · Slack · Discord · Generic"]
    Ext["External Sources\nRSS/Atom · GitHub · HN"]

    Browser --> Nginx
    Nginx -- "/api/* (SSE ready)\n/swagger-ui/*\n/v3/api-docs" --> API
    API --> PG
    API --> LLM
    API -. "Optional" .-> R2
    API --> Hooks
    API --> Ext
```

### 2.2 Confirmed Technology Stack

| Layer | Choice | Architectural Rationale |
|---|---|---|
| **Runtime** | **Java 21 (Virtual Threads)** | Lightweight virtual threads (`spring.threads.virtual.enabled=true`) handle high-concurrency I/O fan-out (feed polling, RSS probing, GitHub inspection, LLM synthesis, webhook delivery) inside a compact JVM heap (`-Xms256m -Xmx512m`). |
| **Backend Framework** | **Spring Boot 3.4** | Modern `RestClient`, Flyway auto-migration, SpringDoc OpenAPI (`/swagger-ui.html`, `/v3/api-docs`), and clean env-driven configuration. |
| **Data Access** | **MyBatis-Plus 3.5 + PGobject JSONB** | Explicit `PGobject("jsonb")` TypeHandlers for zero-cast-error PostgreSQL `JSONB` persistence and clean SQL control. |
| **Database** | **PostgreSQL 16 (`pgvector`-ready)** | Unified relational + `JSONB` store compatible with local Docker (`pgvector/pgvector:pg16`), Neon, and Supabase via standard JDBC. |
| **Frontend** | **Vite + React + TypeScript + Tailwind + TanStack Query** | Responsive two-pane RSS layout with collapsible sidebar unread counters, Compact/Card views, Vim-style shortcuts (`j/k/o/m/b//?`), Markdown reader, and dark/light themes. |
| **LLM Integration** | **OpenAI-Compatible Client + Deterministic Fallback** | Works with any `/chat/completions` provider; degrades gracefully to deterministic heuristic scoring, extractive Q&A, and Markdown digests when `FATHOM_LLM_API_KEY` is blank. |
| **Snapshot Storage** | **Local FS (Default) / Cloudflare R2 (Optional)** | Abstracted behind `SnapshotStorage` and toggled via `FATHOM_R2_ENABLED=true`. |
| **Access Control** | **Public Read-Only + Admin JWT Auth** | Public visitors can browse feeds, scorecards, library exports, and daily digests. All mutating/expensive routes and `GET /api/webhooks` require an Admin HS256 Bearer JWT issued via `POST /api/auth/login`. |

---

## 3. Database Schema (Flyway)

Managed via `V1__init.sql`, `V2__seed_starter_packs.sql`, and `V3__rss_platform_enhancements.sql`.

### 3.1 `sources`
Tracks configured RSS/Atom feeds, GitHub searches/releases, and HN Algolia queries across Starter Packs.

| Column | Type | Description |
|---|---|---|
| `id` | `BIGSERIAL` (PK) | Unique source identifier |
| `pack_code` | `VARCHAR(64)` | Starter Pack slug (`ai_agent`, `ai_engineering`, `oss_design`) |
| `source_type` | `VARCHAR(32)` | Connector type (`github_search`, `github_release`, `hn`, `rss`, `manual`) |
| `name` | `VARCHAR(200)` | Human-readable source label |
| `endpoint` | `TEXT` | Feed URL, `owner/repo`, or search query |
| `config_json` | `JSONB` | Connector parameters (`sort`, `perPage`, `minPoints`, `defaultContentType`, `provenance`) |
| `fetch_interval_min` | `INTEGER` | Polling cadence in minutes (default `60`) |
| `enabled` | `BOOLEAN` | Whether scheduled polling is active |
| `last_fetched_at` | `TIMESTAMPTZ` | Timestamp of last fetch attempt |
| `last_error` | `TEXT` | Last ingestion error for observability |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Audit timestamps |

### 3.2 `items`
Canonical deduplicated units of technical signal with provenance and inspection metadata.

| Column | Type | Description |
|---|---|---|
| `id` | `BIGSERIAL` (PK) | Unique item identifier |
| `source_id` | `BIGINT` (`FK -> sources.id`) | Originating source (nullable for manual URL ingest) |
| `canonical_url` | `TEXT` (UNIQUE) | Normalized URL used for cross-source deduplication |
| `content_type` | `VARCHAR(32)` | Classification (`skill`, `harness`, `agent`, `repo`, `article`) |
| `provenance` | `VARCHAR(32)` | Origin class (`official`, `engineering_blog`, `github_radar`, `community`, `manual`) |
| `title` | `VARCHAR(512)` | Item title |
| `author` | `VARCHAR(200)` | Author or repository owner |
| `raw_summary` | `TEXT` | Raw excerpt / description / feed summary |
| `raw_content` | `TEXT` | Captured README / article body |
| `metadata_json` | `JSONB` | Hard metrics & inspection artifacts (`stars`, `forks`, `language`, `license`, `detected_files`, `skill_md_content`, `hn_points`, `snapshot_ref`) |
| `status` | `VARCHAR(32)` | Lifecycle state (`pending`, `analyzed`, `failed`) |
| `published_at` | `TIMESTAMPTZ` | Original upstream publication timestamp |
| `fetched_at` | `TIMESTAMPTZ` | Ingestion timestamp |

### 3.3 `item_analyses`
Verification scorecards combining deterministic Skill security audits and AI/heuristic scoring.

| Column | Type | Description |
|---|---|---|
| `id` | `BIGSERIAL` (PK) | Unique analysis identifier |
| `item_id` | `BIGINT` (UNIQUE `FK -> items.id`) | Target item |
| `one_liner` | `TEXT` | Concise single-sentence technical synthesis |
| `verdict` | `VARCHAR(32)` | High-level verdict (`must_read`, `skim`, `skip`) |
| `score` | `INTEGER` (0–100) | Composite engineering signal score |
| `highlights_json` | `JSONB` | Array of verified technical highlights |
| `fit_scenarios` | `TEXT` | When and for whom this signal is actionable |
| `tags_json` | `JSONB` | Normalized topic tags |
| `security_report_json` | `JSONB` | Structured audit (`risk_level`: `low`/`medium`/`high`, `has_skill_md`, `findings[]`) |
| `model_name` | `VARCHAR(128)` | LLM model identifier (or `heuristic-v1` in zero-key fallback mode) |
| `analyzed_at` | `TIMESTAMPTZ` | Analysis generation timestamp |

### 3.4 `user_notes`
Persistent read/unread state, bookmarks, and personal Markdown notes per item.

| Column | Type | Description |
|---|---|---|
| `id` | `BIGSERIAL` (PK) | Unique note identifier |
| `item_id` | `BIGINT` (UNIQUE `FK -> items.id`) | Associated item |
| `is_bookmarked` | `BOOLEAN` | Saved to Library & Markdown export |
| `is_read` | `BOOLEAN` | Read/unread status (indexed for fast unread stats) |
| `note_markdown` | `TEXT` | Personal Markdown notes |
| `updated_at` | `TIMESTAMPTZ` | Last update timestamp |

### 3.5 `daily_digests`
Persisted editorial briefings generated on demand or via scheduled cron (`V3__rss_platform_enhancements.sql`).

| Column | Type | Description |
|---|---|---|
| `id` | `BIGSERIAL` (PK) | Unique digest identifier |
| `digest_date` | `DATE` | Briefing date |
| `title` | `TEXT` | Digest title |
| `summary_markdown` | `TEXT` | Rendered editorial Markdown briefing |
| `item_count` | `INT` | Total signals reviewed in window |
| `must_read_count` | `INT` | Count of `must_read` signals |
| `top_items_json` | `JSONB` | Ranked top signals (`itemId`, `title`, `canonicalUrl`, `verdict`, `score`, `oneLiner`, `packCode`) |
| `pushed_at` | `TIMESTAMPTZ` | Last successful webhook push timestamp |
| `created_at` | `TIMESTAMPTZ` | Creation timestamp |

### 3.6 `webhooks`
Admin-only outbound delivery targets for Daily Digest notifications (`V3__rss_platform_enhancements.sql`).

| Column | Type | Description |
|---|---|---|
| `id` | `BIGSERIAL` (PK) | Unique webhook identifier |
| `name` | `TEXT` | Display label |
| `provider` | `TEXT` | Payload adapter (`feishu`, `slack`, `discord`, `generic`) |
| `webhook_url` | `TEXT` | Destination webhook endpoint (protected behind Admin Auth) |
| `enabled` | `BOOLEAN` | Active for digest delivery |
| `last_pushed_at` | `TIMESTAMPTZ` | Last delivery timestamp |
| `last_status` | `TEXT` | Last delivery status (`ok` / `error`) |
| `last_error` | `TEXT` | Last failure message for troubleshooting |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Audit timestamps |

### 3.7 `study_sessions` *(Future Roadmap Placeholder)*
Reserved table (`id`, `item_id`, `repo_url`, `architecture_mermaid`, `roadmap_json`, `qa_history_json`, `status`, `created_at`, `updated_at`) kept ready for the planned Source Code Study Workbench.

---

## 4. Core REST API Surface

| Area | Endpoint | Auth | Purpose |
|---|---|---|---|
| **Health & Auth** | `GET /api/health`, `POST /api/auth/login`, `GET /api/auth/me` | Public | Runtime health, Admin HS256 JWT login, session status |
| **Stats** | `GET /api/stats/summary` | Public | Global, per-pack, and per-source total/unread/bookmarked/must-read counts |
| **Feed & Reader** | `GET /api/items`, `GET /api/items/{id}` | Public | Filterable signal feed (`pack`, `sourceId`, `contentType`, `verdict`, `riskLevel`, `unreadOnly`, `q`) and full item detail |
| **Triage & Q&A** | `POST /api/items/mark-read`, `PUT /api/items/{id}/note`, `POST /api/items/ingest`, `POST /api/items/{id}/reanalyze`, `POST /api/items/{id}/ask` | Admin | Batch mark-read, bookmarks/notes, manual URL ingest, re-analysis, grounded AI Q&A |
| **Sources & OPML** | `GET /api/packs`, `GET /api/sources`, `GET /api/sources/opml/export` | Public | Browse packs, sources, and download OPML 2.0 |
| **Sources Admin** | `PATCH /api/packs/{packCode}`, `POST/PATCH/DELETE /api/sources`, `POST /api/sources/fetch-now`, `POST /api/sources/{id}/fetch`, `POST /api/sources/probe`, `POST /api/sources/opml/import` | Admin | Manage packs/sources, trigger Virtual-Thread fetch, auto-probe blog RSS, import OPML 2.0 |
| **Library** | `GET /api/library`, `GET /api/library/export` | Public | Saved items/notes search and Markdown export download |
| **Digests** | `GET /api/digests` (Public), `POST /api/digests/generate` (Admin) | Mixed | View historical briefings; generate 24h/7d digest with optional webhook push |
| **Webhooks** | `GET /api/webhooks`, `POST /api/webhooks`, `DELETE /api/webhooks/{id}`, `POST /api/webhooks/{id}/test` | **Admin** | Manage Feishu/Slack/Discord/Generic webhook targets & send test pushes |

---

## 5. Verification & Skill Security Pipeline

1. **Deterministic Skill Security Scanner (`SkillSecurityScanner`)**: Runs static regex rules on `SKILL.md` and raw content prior to any LLM call (immune to prompt injection), flagging:
   - `RCE_PIPE_SHELL` (`high`): `curl`/`wget` piped into `sh`/`bash`/`zsh`/`python`/`node`
   - `DESTRUCTIVE_RM_RF` (`high`): `rm -rf` targeting `/`, `~`, `$HOME`, `*`, or `--no-preserve-root`
   - `CREDENTIAL_ENV_EXFIL` (`high`): `printenv`/`.env`/`id_rsa`/AWS creds piped or posted over HTTP
   - `PROMPT_INJECTION_OVERRIDE` (`high`): instruction-override or system-prompt exfiltration phrases
   - `OBFUSCATED_BASE64_EXEC` (`medium`): `base64 -d | sh/bash/eval`
   - `BROAD_PERMISSION_CHMOD` (`medium`): `chmod 777` or `sudo chmod +s`
   - `SENSITIVE_FILE_ACCESS` (`medium`): direct references to `~/.ssh/id_rsa`, `~/.aws/credentials`, `/etc/shadow`, `.kube/config`
2. **AI Verification Scorecard (`VerificationAnalyzer`)**: Calls the configured OpenAI-compatible model for structured JSON (`one_liner`, `verdict`, `score`, `highlights`, `fit_scenarios`, `tags`), or automatically runs deterministic heuristic scoring (`heuristic-v1`) when no API key is configured.

---

## 6. Future Roadmap

1. **Source Code Study Workbench** *(backed by `study_sessions`)*:
   - Shallow-clone target GitHub repositories into isolated workspaces, parse directory trees & entry points, synthesize interactive Mermaid architecture maps, generate guided source-code reading roadmaps, and support `file:line`-cited SSE code Q&A.
2. **`pgvector` Semantic Search & Hybrid Retrieval**:
   - Index item summaries, `user_notes`, and digest highlights in PostgreSQL via `pgvector` for hybrid keyword + semantic search.
3. **MCP Server Export**:
   - Expose Fathom's curated signals, security verdicts, daily digests, and personal notes over the Model Context Protocol (MCP) for local coding agents.
