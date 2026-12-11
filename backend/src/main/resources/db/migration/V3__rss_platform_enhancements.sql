-- Fathom RSS & Developer Signal Platform Enhancements
-- Adds daily_digests and webhooks tables (preserving study_sessions untouched)

CREATE TABLE IF NOT EXISTS daily_digests (
    id               BIGSERIAL PRIMARY KEY,
    digest_date      DATE        NOT NULL,
    title            TEXT        NOT NULL,
    summary_markdown TEXT        NOT NULL,
    item_count       INT         NOT NULL DEFAULT 0,
    must_read_count  INT         NOT NULL DEFAULT 0,
    top_items_json   JSONB       NOT NULL DEFAULT '[]'::jsonb,
    pushed_at        TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_daily_digests_date_created ON daily_digests (digest_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS webhooks (
    id             BIGSERIAL PRIMARY KEY,
    name           TEXT        NOT NULL,
    provider       TEXT        NOT NULL DEFAULT 'generic',
    webhook_url    TEXT        NOT NULL,
    enabled        BOOLEAN     NOT NULL DEFAULT TRUE,
    last_pushed_at TIMESTAMPTZ,
    last_status    TEXT,
    last_error     TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhooks_enabled ON webhooks (enabled);
CREATE INDEX IF NOT EXISTS idx_user_notes_is_read ON user_notes (is_read);
