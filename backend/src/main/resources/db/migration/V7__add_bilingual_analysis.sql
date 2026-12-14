-- Fathom V7: Bilingual AI Analysis columns on item_analyses
-- Stores single-call bilingual titles, summaries, and highlights while preserving legacy columns.

ALTER TABLE item_analyses
    ADD COLUMN IF NOT EXISTS title_zh TEXT,
    ADD COLUMN IF NOT EXISTS title_en TEXT,
    ADD COLUMN IF NOT EXISTS summary_zh TEXT,
    ADD COLUMN IF NOT EXISTS summary_en TEXT,
    ADD COLUMN IF NOT EXISTS highlights_zh_json TEXT,
    ADD COLUMN IF NOT EXISTS highlights_en_json TEXT;
