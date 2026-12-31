-- D1 的本地编号不能跨库复用。只清除原始精选记录，不覆盖后续修正的关联。
UPDATE model_catalog_entries
SET related_item_id = NULL
WHERE source = 'curated' AND (
    (slug = 'gemini-live-duplex-1' AND related_item_id = 1328) OR
    (slug = 'openai-skydive' AND related_item_id = 1057) OR
    (slug = 'qwen-image-2-1' AND related_item_id = 945) OR
    (slug = 'gemini-4-neon' AND related_item_id = 234)
);

-- 写入与版本递增在同一事务内完成。每次命中只按主键读取这一行。
CREATE TABLE IF NOT EXISTS content_cache_version (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    content INTEGER NOT NULL DEFAULT 0,
    models INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO content_cache_version (id) VALUES (1);

CREATE INDEX IF NOT EXISTS idx_model_catalog_related_item
    ON model_catalog_entries (related_item_id) WHERE related_item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_model_refresh_success
    ON model_catalog_refresh_runs (id DESC) WHERE status = 'ok';

-- 只有关联文章的可见性可能发生变化时才同时刷新模型目录。
CREATE TRIGGER IF NOT EXISTS cache_items_insert AFTER INSERT ON items
BEGIN
    UPDATE content_cache_version SET content = content + 1,
        models = models + EXISTS (SELECT 1 FROM model_catalog_entries WHERE related_item_id = NEW.id) WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS cache_items_update AFTER UPDATE ON items
BEGIN
    UPDATE content_cache_version SET content = content + 1,
        models = models + EXISTS (SELECT 1 FROM model_catalog_entries WHERE related_item_id IN (OLD.id, NEW.id)) WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS cache_items_delete AFTER DELETE ON items
BEGIN
    UPDATE content_cache_version SET content = content + 1,
        models = models + EXISTS (SELECT 1 FROM model_catalog_entries WHERE related_item_id = OLD.id) WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS cache_item_analyses_insert AFTER INSERT ON item_analyses
BEGIN
    UPDATE content_cache_version SET content = content + 1,
        models = models + EXISTS (SELECT 1 FROM model_catalog_entries WHERE related_item_id = NEW.item_id) WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS cache_item_analyses_update AFTER UPDATE ON item_analyses
BEGIN
    UPDATE content_cache_version SET content = content + 1,
        models = models + EXISTS (SELECT 1 FROM model_catalog_entries WHERE related_item_id IN (OLD.item_id, NEW.item_id)) WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS cache_item_analyses_delete AFTER DELETE ON item_analyses
BEGIN
    UPDATE content_cache_version SET content = content + 1,
        models = models + EXISTS (SELECT 1 FROM model_catalog_entries WHERE related_item_id = OLD.item_id) WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS cache_sources_insert AFTER INSERT ON sources
BEGIN
    UPDATE content_cache_version SET content = content + 1 WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS cache_sources_update AFTER UPDATE ON sources
BEGIN
    UPDATE content_cache_version SET content = content + 1 WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS cache_sources_delete AFTER DELETE ON sources
BEGIN
    UPDATE content_cache_version SET content = content + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS cache_daily_digests_insert AFTER INSERT ON daily_digests
BEGIN
    UPDATE content_cache_version SET content = content + 1 WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS cache_daily_digests_update AFTER UPDATE ON daily_digests
BEGIN
    UPDATE content_cache_version SET content = content + 1 WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS cache_daily_digests_delete AFTER DELETE ON daily_digests
BEGIN
    UPDATE content_cache_version SET content = content + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS cache_model_catalog_entries_insert AFTER INSERT ON model_catalog_entries
BEGIN
    UPDATE content_cache_version SET models = models + 1 WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS cache_model_catalog_entries_update AFTER UPDATE ON model_catalog_entries
BEGIN
    UPDATE content_cache_version SET models = models + 1 WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS cache_model_catalog_entries_delete AFTER DELETE ON model_catalog_entries
BEGIN
    UPDATE content_cache_version SET models = models + 1 WHERE id = 1;
END;
