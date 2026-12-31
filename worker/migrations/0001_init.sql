-- Fathom Cloudflare D1 (SQLite) Schema
-- 由 backend/src/main/resources/db/migration/V1..V9 忠实翻译而来。
-- 约定：时间戳字段统一为 TEXT（ISO-8601 UTC 字符串），布尔字段统一为 INTEGER（0/1），
-- JSONB / TEXT[] 统一为 TEXT（保存合法 JSON），并保留所有唯一约束与索引。

CREATE TABLE IF NOT EXISTS sources (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    pack_code          VARCHAR(64)  NOT NULL,
    source_type        VARCHAR(32)  NOT NULL,
    name               VARCHAR(200) NOT NULL,
    endpoint           TEXT         NOT NULL,
    config_json        TEXT         NOT NULL DEFAULT '{}',
    fetch_interval_min INTEGER      NOT NULL DEFAULT 60,
    enabled            INTEGER      NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    last_fetched_at    TEXT,
    last_error         TEXT,
    created_at         TEXT         NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at         TEXT         NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT uq_sources_pack_type_endpoint UNIQUE (pack_code, source_type, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_sources_pack_code ON sources (pack_code);
CREATE INDEX IF NOT EXISTS idx_sources_enabled ON sources (enabled);

CREATE TABLE IF NOT EXISTS users (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    github_id    VARCHAR(64) UNIQUE,
    username     VARCHAR(128) NOT NULL UNIQUE,
    display_name VARCHAR(255),
    avatar_url   TEXT,
    role         VARCHAR(32)  NOT NULL DEFAULT 'USER',
    created_at   TEXT         NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at   TEXT         NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS items (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id     INTEGER REFERENCES sources(id) ON DELETE SET NULL,
    canonical_url TEXT         NOT NULL UNIQUE,
    content_type  VARCHAR(32)  NOT NULL DEFAULT 'article',
    provenance    VARCHAR(32)  NOT NULL DEFAULT 'community',
    title         VARCHAR(512) NOT NULL,
    author        VARCHAR(200),
    raw_summary   TEXT,
    raw_content   TEXT,
    metadata_json TEXT         NOT NULL DEFAULT '{}',
    status        VARCHAR(32)  NOT NULL DEFAULT 'pending',
    published_at  TEXT,
    fetched_at    TEXT         NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_items_source_id ON items (source_id);
CREATE INDEX IF NOT EXISTS idx_items_content_type ON items (content_type);
CREATE INDEX IF NOT EXISTS idx_items_status ON items (status);
CREATE INDEX IF NOT EXISTS idx_items_published_at ON items (published_at DESC);
CREATE INDEX IF NOT EXISTS idx_items_fetched_at ON items (fetched_at DESC);

CREATE TABLE IF NOT EXISTS item_analyses (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id              INTEGER     NOT NULL UNIQUE REFERENCES items(id) ON DELETE CASCADE,
    one_liner            TEXT        NOT NULL,
    verdict              VARCHAR(32) NOT NULL DEFAULT 'skim',
    score                INTEGER     NOT NULL DEFAULT 50 CHECK (score >= 0 AND score <= 100),
    highlights_json      TEXT        NOT NULL DEFAULT '[]',
    fit_scenarios        TEXT,
    tags_json            TEXT        NOT NULL DEFAULT '[]',
    security_report_json TEXT        NOT NULL DEFAULT '{}',
    model_name           VARCHAR(128),
    analyzed_at          TEXT        NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    title_zh             TEXT,
    title_en             TEXT,
    summary_zh           TEXT,
    summary_en           TEXT,
    highlights_zh_json   TEXT,
    highlights_en_json   TEXT
);

CREATE INDEX IF NOT EXISTS idx_item_analyses_verdict ON item_analyses (verdict);
CREATE INDEX IF NOT EXISTS idx_item_analyses_score ON item_analyses (score DESC);

CREATE TABLE IF NOT EXISTS user_notes (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id       INTEGER     NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    is_bookmarked INTEGER     NOT NULL DEFAULT 0 CHECK (is_bookmarked IN (0, 1)),
    is_read       INTEGER     NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
    note_markdown TEXT        NOT NULL DEFAULT '',
    updated_at    TEXT        NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT uq_user_notes_user_item UNIQUE (user_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_user_notes_bookmarked ON user_notes (is_bookmarked);
CREATE INDEX IF NOT EXISTS idx_user_notes_is_read ON user_notes (is_read);
CREATE INDEX IF NOT EXISTS idx_user_notes_user_bookmarked ON user_notes (user_id, is_bookmarked);
CREATE INDEX IF NOT EXISTS idx_user_notes_user_is_read ON user_notes (user_id, is_read);

-- Phase 2 placeholder: interactive source-code deep-dive sessions
CREATE TABLE IF NOT EXISTS study_sessions (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id              INTEGER     NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    repo_url             TEXT        NOT NULL,
    architecture_mermaid TEXT,
    roadmap_json         TEXT        NOT NULL DEFAULT '[]',
    qa_history_json      TEXT        NOT NULL DEFAULT '[]',
    status               VARCHAR(32) NOT NULL DEFAULT 'planned',
    created_at           TEXT        NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at           TEXT        NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_study_sessions_item_id ON study_sessions (item_id);

CREATE TABLE IF NOT EXISTS daily_digests (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    digest_date      TEXT    NOT NULL,
    title            TEXT    NOT NULL,
    summary_markdown TEXT    NOT NULL,
    item_count       INTEGER NOT NULL DEFAULT 0,
    must_read_count  INTEGER NOT NULL DEFAULT 0,
    top_items_json   TEXT    NOT NULL DEFAULT '[]',
    pushed_at        TEXT,
    created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_daily_digests_date_created ON daily_digests (digest_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS webhooks (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    name           TEXT    NOT NULL,
    provider       TEXT    NOT NULL DEFAULT 'generic',
    webhook_url    TEXT    NOT NULL,
    enabled        INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    last_pushed_at TEXT,
    last_status    TEXT,
    last_error     TEXT,
    created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_webhooks_enabled ON webhooks (enabled);

CREATE TABLE IF NOT EXISTS model_catalog_entries (
    slug                VARCHAR(128) PRIMARY KEY,
    name                VARCHAR(200) NOT NULL,
    vendor              VARCHAR(128) NOT NULL,
    vendor_badge        VARCHAR(8)   NOT NULL,
    vendor_color        VARCHAR(32)  NOT NULL,
    released_at         VARCHAR(7)   NOT NULL,
    is_new              INTEGER      NOT NULL DEFAULT 0 CHECK (is_new IN (0, 1)),
    category            VARCHAR(32)  NOT NULL,
    categories_json     TEXT         NOT NULL DEFAULT '[]',
    access_type         VARCHAR(32)  NOT NULL,
    has_free_tier       INTEGER      NOT NULL DEFAULT 0 CHECK (has_free_tier IN (0, 1)),
    pricing_tier        VARCHAR(32)  NOT NULL,
    official_url        TEXT         NOT NULL,
    platforms_json      TEXT         NOT NULL DEFAULT '[]',
    related_item_id     INTEGER,
    tagline_zh          TEXT         NOT NULL,
    tagline_en          TEXT         NOT NULL,
    what_it_does_zh     TEXT         NOT NULL,
    what_it_does_en     TEXT         NOT NULL,
    highlights_zh_json  TEXT         NOT NULL DEFAULT '[]',
    highlights_en_json  TEXT         NOT NULL DEFAULT '[]',
    how_to_use_zh       TEXT         NOT NULL,
    how_to_use_en       TEXT         NOT NULL,
    price_summary_zh    TEXT         NOT NULL,
    price_summary_en    TEXT         NOT NULL,
    price_detail_zh     TEXT         NOT NULL,
    price_detail_en     TEXT         NOT NULL,
    best_for_zh         TEXT         NOT NULL,
    best_for_en         TEXT         NOT NULL,
    source              VARCHAR(32)  NOT NULL DEFAULT 'curated',
    sort_order          INTEGER      NOT NULL DEFAULT 100,
    created_at          TEXT         NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at          TEXT         NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_model_catalog_entries_order
    ON model_catalog_entries (sort_order ASC, released_at DESC);

CREATE TABLE IF NOT EXISTS model_catalog_refresh_runs (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    run_date                TEXT    NOT NULL,
    status                  VARCHAR(32) NOT NULL,
    discovered_items        INTEGER NOT NULL DEFAULT 0,
    discovered_openrouter   INTEGER NOT NULL DEFAULT 0,
    candidates_after_dedup  INTEGER NOT NULL DEFAULT 0,
    inserted_count          INTEGER NOT NULL DEFAULT 0,
    updated_count           INTEGER NOT NULL DEFAULT 0,
    rejected_count          INTEGER NOT NULL DEFAULT 0,
    llm_called              INTEGER NOT NULL DEFAULT 0 CHECK (llm_called IN (0, 1)),
    llm_model               VARCHAR(128),
    error_message           TEXT,
    created_at              TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_model_catalog_refresh_runs_date
    ON model_catalog_refresh_runs (run_date DESC, created_at DESC);
