-- 详情关联、周榜和订阅源均以发布时间为准，缺失时使用抓取时间。
CREATE INDEX IF NOT EXISTS idx_items_effective_time
    ON items (COALESCE(published_at, fetched_at) DESC);
