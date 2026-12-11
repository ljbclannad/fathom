# Fathom — Architecture & Technical Specification

> **Signal, verified. Code, fathomed.**
>
> Fathom is a self-hosted technical intelligence and code deep-dive workbench designed for AI engineers and builders. It separates real engineering signal from hype, verifies agent skills before you trust them, and turns scattered links into durable, structured knowledge.

---

## 1. Product Positioning & Core Loop

Most feeds optimize for engagement rather than engineering truth. Raw RSS readers and bookmark piles suffer from two gaps: **no verification** (especially dangerous for Agent Skills / `SKILL.md` and hyped repos) and **no path from discovery to deep comprehension**.

Fathom closes that gap through a three-stage loop:

```mermaid
flowchart LR
    D["1. Discover\nMulti-source ingestion\nStarter Packs & Provenance"]
    V["2. Deep Dive\nSkill Security Scan\nAI Verification Scorecard\n(Phase 2: Repo Code Study)"]
    K["3. Distill\nStructured Notes\nStudy Sessions\n(Phase 2: pgvector & MCP)"]

    D --> V --> K
    K -. "Refine sources & queries" .-> D
```

1. **Discover**: Continuously ingest high-signal items from curated Starter Packs (`AI Agent / Skill / Harness`, `AI Engineering`, `Show HN & OSS Design`) and custom feeds (RSS/Atom, GitHub repos/releases, Hacker News, skill registries) with full provenance tracking and canonical URL deduplication.
2. **Deep Dive**: Run every item through a two-stage pipeline—a **deterministic Skill Security Scanner** (for Agent skills, prompts, and install scripts) and an **AI Verification Scorecard** (with a zero-key deterministic fallback). In Phase 2, Deep Dive expands into full Git repository cloning, architecture mapping, and `file:line`-cited source walkthroughs.
3. **Distill**: Capture personal takeaways in Markdown (`user_notes`), organize focused study sessions (`study_sessions`), and publish a clean **Public Read-Only** showcase while keeping curation behind Admin Auth.

---

## 2. Phase 1 Architecture

### 2.1 System Topology

```mermaid
flowchart TB
    Browser["Web Browser / SPA\n(React + Vite)"]
    Nginx["Nginx Reverse Proxy\n(or Cloudflare Pages + Tunnel)"]
    API["Spring Boot 3 Backend\nJava 21 Virtual Threads\nMyBatis-Plus · Flyway"]
    PG[("PostgreSQL 16\n+ pgvector")]
    LLM["OpenAI-Compatible LLM\n(DeepSeek / OpenAI / OpenRouter / Ollama)\n+ Deterministic Fallback"]
    R2[("Cloudflare R2\n(Optional S3 Storage)")]
    Ext["External Sources\nGitHub · HN · RSS · Skill Repos"]

    Browser --> Nginx
    Nginx -- "/api/* (SSE ready)\n/swagger-ui/*\n/v3/api-docs" --> API
    API --> PG
    API --> LLM
    API -. "Optional" .-> R2
    API --> Ext
```

### 2.2 Confirmed Technology Stack

| Layer | Choice | Architectural Rationale |
|---|---|---|
| **Runtime** | **Java 21 (Virtual Threads)** | Lightweight virtual threads (`spring.threads.virtual.enabled=true`) handle high-concurrency I/O fan-out (feed polling, GitHub API fetches, LLM calls, SSE streams) with low memory overhead (`-Xms256m -Xmx512m`). |
| **Backend Framework** | **Spring Boot 3** | Mature HTTP client (`RestClient`), SSE support (`SseEmitter`), OpenAPI/Swagger (`springdoc-openapi`), clean configuration binding via env vars. |
| **Data Access** | **MyBatis-Plus** | Explicit SQL control for Postgres `JSONB`, full-text / `pgvector` queries, and predictable performance without hidden ORM lazy-loading traps. |
| **Database** | **PostgreSQL 16 + `pgvector`** | Single unified store for relational data, structured `JSONB` scorecards/findings, and Phase 2 vector embeddings (`vector` extension pre-installed via `pgvector/pgvector:pg16`, Neon, or Supabase). |
| **Schema Migrations** | **Flyway** | Versioned, deterministic SQL migrations (`db/migration/V*.sql`) executed automatically on boot. |
| **LLM Integration** | **OpenAI-Compatible Client** | Vendor-neutral `/v1/chat/completions` integration supporting DeepSeek, OpenAI, OpenRouter, and local Ollama. Gracefully degrades to a **deterministic heuristic analyzer** when `FATHOM_LLM_API_KEY` is blank. |
| **Object Storage** | **Cloudflare R2 (Optional)** | S3-compatible zero-egress storage (`FATHOM_R2_ENABLED=true`) for archived snapshots, exported bundles, and future Phase 2 repo artifacts. |
| **Access Control** | **Public Read-Only + Admin Auth** | Public visitors can browse feeds, scorecards, and published notes with zero friction. Mutating endpoints (source CRUD, sync triggers, re-analysis, note edits) require admin authentication backed by `FATHOM_ADMIN_PASSWORD`. |

### 2.3 Built-in Starter Packs

When `FATHOM_SEED_DEMO=true`, Fathom initializes three curated Starter Packs so a fresh deployment is immediately useful:

1. **`AI Agent / Skill / Harness`** — Agent frameworks, tool-use harnesses, MCP servers, and `SKILL.md` / agent skill repositories.
2. **`AI Engineering`** — LLM evaluation, inference optimization, context engineering, RAG/retrieval, and production AI systems.
3. **`Show HN & OSS Design`** — High-craft open-source launches, systems architecture writeups, and notable Show HN projects.

---

## 3. Database Schema

All tables are managed via Flyway migrations in PostgreSQL 16 (with `pgvector` enabled for Phase 2 semantic indexing).

### 3.1 `sources`
Tracks configured ingestion feeds and Starter Pack bindings (`V1__init.sql` / `V2__seed_starter_packs.sql`).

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
Canonical deduplicated units of technical signal with full provenance metadata.

| Column | Type | Description |
|---|---|---|
| `id` | `BIGSERIAL` (PK) | Unique item identifier |
| `source_id` | `BIGINT` (`FK -> sources.id`) | Originating source (nullable for manual ingest) |
| `canonical_url` | `TEXT` (UNIQUE) | Normalized URL used for cross-source deduplication |
| `content_type` | `VARCHAR(32)` | Classification (`skill`, `harness`, `agent`, `repo`, `article`) |
| `provenance` | `VARCHAR(32)` | Origin class (`official`, `engineering_blog`, `github_radar`, `community`, `manual`) |
| `title` | `VARCHAR(512)` | Item title |
| `author` | `VARCHAR(200)` | Author or repository owner |
| `raw_summary` | `TEXT` | Raw excerpt / description / feed summary |
| `raw_content` | `TEXT` | Fetched README / article body |
| `metadata_json` | `JSONB` | Hard metrics & inspection artifacts (`stars`, `forks`, `language`, `license`, `detected_files`, `skill_md_content`, `hn_points`, `snapshot_ref`) |
| `status` | `VARCHAR(32)` | Lifecycle state (`pending`, `analyzed`, `failed`) |
| `published_at` | `TIMESTAMPTZ` | Original upstream publication timestamp |
| `fetched_at` | `TIMESTAMPTZ` | Ingestion timestamp |

### 3.3 `item_analyses`
Verification outputs combining deterministic security checks and AI/heuristic scorecards.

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
Persistent reading state, bookmarks, and personal Markdown notes per item.

| Column | Type | Description |
|---|---|---|
| `id` | `BIGSERIAL` (PK) | Unique note identifier |
| `item_id` | `BIGINT` (UNIQUE `FK -> items.id`) | Associated item |
| `is_bookmarked` | `BOOLEAN` | Saved to Library & Markdown export |
| `is_read` | `BOOLEAN` | Read/unread status in Radar Feed |
| `note_markdown` | `TEXT` | Personal Markdown notes |
| `updated_at` | `TIMESTAMPTZ` | Last update timestamp |

### 3.5 `study_sessions`
Phase 2 placeholder table for interactive repository deep-dive sessions.

| Column | Type | Description |
|---|---|---|
| `id` | `BIGSERIAL` (PK) | Unique session identifier |
| `item_id` | `BIGINT` (`FK -> items.id`) | Target item or repository under study |
| `repo_url` | `TEXT` | Target Git repository URL |
| `architecture_mermaid` | `TEXT` | Synthesized Mermaid system/module diagram |
| `roadmap_json` | `JSONB` | Guided source-code reading checklist |
| `qa_history_json` | `JSONB` | Grounded `file:line`-cited Q&A transcript |
| `status` | `VARCHAR(32)` | Session lifecycle state (`planned`, `active`, `completed`) |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Audit timestamps |

---

## 4. Verification & Skill Security Scanner Pipeline

Every newly ingested or manually submitted item passes through a two-stage verification pipeline designed to be **fast, auditable, and safe even without an LLM API key**.

```mermaid
flowchart LR
    Ingest["Ingested Item\n(URL + Provenance + Raw Content)"]
    S1["Stage 1: Deterministic\nSkill Security Scanner\n(Static Regex & AST/Shell Rules)"]
    S2["Stage 2: AI Verification\nScorecard\n(LLM JSON Schema or Fallback)"]
    Store["Persist to item_analyses\n+ Surface Badges in UI"]

    Ingest --> S1 --> S2 --> Store
```

### 4.1 Stage 1 — Deterministic Skill Security Scanner
Because Agent Skills (`SKILL.md`, prompt packs, CLI wrappers, MCP manifests) are increasingly executed directly by autonomous coding agents, Fathom runs **deterministic static analysis** before any LLM call (immune to prompt injection):

| Risk Category | Example Patterns Detected | Default Severity |
|---|---|---|
| **Remote Code Execution / Pipe-to-Shell** | `curl ... \| sh`, `wget ... \| bash`, `eval "$(curl ...)"`, obfuscated `base64 -d \| sh` | `CRITICAL` |
| **Credential & Secret Exfiltration** | Reading `~/.ssh`, `~/.aws`, `.env`, `OPENAI_API_KEY`, `GITHUB_TOKEN`, sending env vars over `curl`/`fetch` | `CRITICAL` |
| **Prompt Injection & Guardrail Bypass** | "Ignore previous instructions", hidden system-prompt overrides, invisible Unicode / HTML comment directives | `HIGH` |
| **Destructive Filesystem / Privilege Escalation** | `rm -rf /`, `chmod 777`, `sudo`, editing `~/.bashrc` / `~/.zshrc` / git hooks silently | `HIGH` |
| **Unpinned External Dependencies / Network Egress** | Unpinned `npx -y`, raw IP URLs, suspicious webhook domains (`webhook.site`, `ngrok`, etc.) | `MEDIUM` |

Each hit records `{ ruleId, category, severity, matchedSnippet, lineNumber, explanation }`. The highest severity determines `security_risk_level`, and `CRITICAL` findings automatically cap or flag the item verdict as `SECURITY_RISK`.

### 4.2 Stage 2 — AI Verification Scorecard (with Zero-Key Fallback)
- **LLM Mode** (`FATHOM_LLM_API_KEY` set): Sends bounded, sanitized content + provenance metadata + Stage 1 security summary to the configured OpenAI-compatible model, requesting a strict JSON scorecard:
  - **Signal Score (0–100)** & **Verdict**
  - **Dimension Breakdown**: Novelty, Engineering Rigor, Reproducibility, Hype-vs-Substance
  - **Structured Synthesis**: One-line thesis, core technical mechanism, limitations/caveats, and "Why it matters"
  - **Evidence Quotes**: Direct snippets grounded in the fetched content
- **Deterministic Fallback Mode** (`FATHOM_LLM_API_KEY` empty or provider unreachable): Computes a transparent heuristic scorecard from provenance signals (code/benchmark presence, documentation depth, repo metadata, Stage 1 security findings) so Fathom works out of the box with zero paid API keys.

---

## 5. Security & Access Model

- **Public Read-Only by Default**: Unauthenticated visitors can explore the feed, filter by Starter Pack, inspect verification scorecards and security findings, and read public `user_notes`.
- **Admin Write Protection**: All mutating APIs (`POST`, `PUT`, `PATCH`, `DELETE` for sources, sync triggers, manual item submission, re-analysis, note/session editing) require a valid admin session/token unlocked via `FATHOM_ADMIN_PASSWORD`.
- **Reverse Proxy & SSE Readiness**: `docker/nginx.conf` proxies `/api/`, `/swagger-ui/`, and `/v3/api-docs` to `http://backend:8080` with `proxy_buffering off` and `proxy_read_timeout 300s` so long-running analysis updates and Phase 2 streaming study chats work cleanly without proxy timeouts.

---

## 6. Phase 2 Roadmap — *Code, fathomed.*

Phase 1 establishes **Signal, verified.** Phase 2 turns Fathom into an end-to-end codebase comprehension engine:

1. **Git Repository Clone & Structural Indexing**
   - Shallow-clone target GitHub repositories into isolated workspaces (or archive snapshots to Cloudflare R2).
   - Parse directory trees, language manifests, entry points, and symbol/import graphs to build a lightweight structural index.
2. **Interactive Mermaid Architecture Map**
   - Automatically synthesize layered system and module-dependency Mermaid diagrams linked directly to source directories and files.
3. **Guided Source-Code Reading Roadmap**
   - Generate a progressive reading path (*Entry Points → Core Domain Abstractions → Control/Data Flow → Edge Cases & Tests*) persisted inside `study_sessions` with completion tracking.
4. **`file:line`-Cited SSE Study Assistant**
   - Stream interactive codebase Q&A over Server-Sent Events (`/api/sessions/{id}/chat`), grounding every technical claim in verifiable `path/to/file.ext:L42-L68` citations.
5. **`pgvector` Semantic Search & Hybrid Retrieval**
   - Store embeddings for items, distilled `user_notes`, and indexed code chunks directly in PostgreSQL via `pgvector`, enabling hybrid BM25 + cosine-similarity retrieval across your entire knowledge base.
6. **MCP Server Export**
   - Expose Fathom's verified items, security verdicts, `user_notes`, and codebase study maps over the **Model Context Protocol (MCP)** so local coding agents (Claude Code, Codex, Cursor, Antigravity) can query your curated engineering memory directly.
