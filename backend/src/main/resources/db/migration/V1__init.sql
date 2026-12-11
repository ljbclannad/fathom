-- Fathom Phase 1 Core Schema
-- PostgreSQL 16 (pgvector-ready)

CREATE TABLE IF NOT EXISTS sources (
    id                 BIGSERIAL PRIMARY KEY,
    pack_code          VARCHAR(64)  NOT NULL,
    source_type        VARCHAR(32)  NOT NULL,
    name               VARCHAR(200) NOT NULL,
    endpoint           TEXT         NOT NULL,
    config_json        JSONB        NOT NULL DEFAULT '{}'::jsonb,
    fetch_interval_min INTEGER      NOT NULL DEFAULT 60,
    enabled            BOOLEAN      NOT NULL DEFAULT TRUE,
    last_fetched_at    TIMESTAMPTZ,
    last_error         TEXT,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_sources_pack_type_endpoint UNIQUE (pack_code, source_type, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_sources_pack_code ON sources (pack_code);
CREATE INDEX IF NOT EXISTS idx_sources_enabled ON sources (enabled);

CREATE TABLE IF NOT EXISTS items (
    id            BIGSERIAL PRIMARY KEY,
    source_id     BIGINT       REFERENCES sources(id) ON DELETE SET NULL,
    canonical_url TEXT         NOT NULL UNIQUE,
    content_type  VARCHAR(32)  NOT NULL DEFAULT 'article',
    provenance    VARCHAR(32)  NOT NULL DEFAULT 'community',
    title         VARCHAR(512) NOT NULL,
    author        VARCHAR(200),
    raw_summary   TEXT,
    raw_content   TEXT,
    metadata_json JSONB        NOT NULL DEFAULT '{}'::jsonb,
    status        VARCHAR(32)  NOT NULL DEFAULT 'pending',
    published_at  TIMESTAMPTZ,
    fetched_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_items_source_id ON items (source_id);
CREATE INDEX IF NOT EXISTS idx_items_content_type ON items (content_type);
CREATE INDEX IF NOT EXISTS idx_items_status ON items (status);
CREATE INDEX IF NOT EXISTS idx_items_published_at ON items (published_at DESC);
CREATE INDEX IF NOT EXISTS idx_items_fetched_at ON items (fetched_at DESC);

CREATE TABLE IF NOT EXISTS item_analyses (
    id                   BIGSERIAL PRIMARY KEY,
    item_id              BIGINT      NOT NULL UNIQUE REFERENCES items(id) ON DELETE CASCADE,
    one_liner            TEXT        NOT NULL,
    verdict              VARCHAR(32) NOT NULL DEFAULT 'skim',
    score                INTEGER     NOT NULL DEFAULT 50 CHECK (score >= 0 AND score <= 100),
    highlights_json      JSONB       NOT NULL DEFAULT '[]'::jsonb,
    fit_scenarios        TEXT,
    tags_json            JSONB       NOT NULL DEFAULT '[]'::jsonb,
    security_report_json JSONB       NOT NULL DEFAULT '{}'::jsonb,
    model_name           VARCHAR(128),
    analyzed_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_item_analyses_verdict ON item_analyses (verdict);
CREATE INDEX IF NOT EXISTS idx_item_analyses_score ON item_analyses (score DESC);

CREATE TABLE IF NOT EXISTS user_notes (
    id            BIGSERIAL PRIMARY KEY,
    item_id       BIGINT      NOT NULL UNIQUE REFERENCES items(id) ON DELETE CASCADE,
    is_bookmarked BOOLEAN     NOT NULL DEFAULT FALSE,
    is_read       BOOLEAN     NOT NULL DEFAULT FALSE,
    note_markdown TEXT        NOT NULL DEFAULT '',
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_notes_bookmarked ON user_notes (is_bookmarked);

-- Phase 2 placeholder: interactive source-code deep-dive sessions
CREATE TABLE IF NOT EXISTS study_sessions (
    id                   BIGSERIAL PRIMARY KEY,
    item_id              BIGINT      NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    repo_url             TEXT        NOT NULL,
    architecture_mermaid TEXT,
    roadmap_json         JSONB       NOT NULL DEFAULT '[]'::jsonb,
    qa_history_json      JSONB       NOT NULL DEFAULT '[]'::jsonb,
    status               VARCHAR(32) NOT NULL DEFAULT 'planned',
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_study_sessions_item_id ON study_sessions (item_id);
