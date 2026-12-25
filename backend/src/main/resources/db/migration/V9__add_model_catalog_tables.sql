-- Fathom /models dynamic catalog persistence & daily refresh run audit log

CREATE TABLE IF NOT EXISTS model_catalog_entries (
    slug                VARCHAR(128) PRIMARY KEY,
    name                VARCHAR(200) NOT NULL,
    vendor              VARCHAR(128) NOT NULL,
    vendor_badge        VARCHAR(8)   NOT NULL,
    vendor_color        VARCHAR(32)  NOT NULL,
    released_at         VARCHAR(7)   NOT NULL,
    is_new              BOOLEAN      NOT NULL DEFAULT FALSE,
    category            VARCHAR(32)  NOT NULL,
    categories_json     JSONB        NOT NULL DEFAULT '[]'::jsonb,
    access_type         VARCHAR(32)  NOT NULL,
    has_free_tier       BOOLEAN      NOT NULL DEFAULT FALSE,
    pricing_tier        VARCHAR(32)  NOT NULL,
    official_url        TEXT         NOT NULL,
    platforms_json      JSONB        NOT NULL DEFAULT '[]'::jsonb,
    related_item_id     BIGINT,
    tagline_zh          TEXT         NOT NULL,
    tagline_en          TEXT         NOT NULL,
    what_it_does_zh     TEXT         NOT NULL,
    what_it_does_en     TEXT         NOT NULL,
    highlights_zh_json  JSONB        NOT NULL DEFAULT '[]'::jsonb,
    highlights_en_json  JSONB        NOT NULL DEFAULT '[]'::jsonb,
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
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_model_catalog_entries_order
    ON model_catalog_entries (sort_order ASC, released_at DESC);

CREATE TABLE IF NOT EXISTS model_catalog_refresh_runs (
    id                      BIGSERIAL PRIMARY KEY,
    run_date                DATE         NOT NULL,
    status                  VARCHAR(32)  NOT NULL,
    discovered_items        INTEGER      NOT NULL DEFAULT 0,
    discovered_openrouter   INTEGER      NOT NULL DEFAULT 0,
    candidates_after_dedup  INTEGER      NOT NULL DEFAULT 0,
    inserted_count          INTEGER      NOT NULL DEFAULT 0,
    updated_count           INTEGER      NOT NULL DEFAULT 0,
    rejected_count          INTEGER      NOT NULL DEFAULT 0,
    llm_called              BOOLEAN      NOT NULL DEFAULT FALSE,
    llm_model               VARCHAR(128),
    error_message           TEXT,
    created_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_model_catalog_refresh_runs_date
    ON model_catalog_refresh_runs (run_date DESC, created_at DESC);
