-- 尝试时间只控制轮转，sources.last_fetched_at 保留最近一次成功抓取的时间。
CREATE TABLE IF NOT EXISTS source_attempts (
    source_id INTEGER PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
    attempted_at TEXT NOT NULL
);

-- 每个源最多积压一轮候选，已入库的条目不会再次参与富化或分析。
CREATE TABLE IF NOT EXISTS fetch_candidates (
    id INTEGER PRIMARY KEY,
    source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    canonical_url TEXT NOT NULL UNIQUE,
    signal_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fetch_candidates_source ON fetch_candidates(source_id, id);

CREATE TABLE IF NOT EXISTS analysis_retries (
    item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
    attempts INTEGER NOT NULL,
    next_retry_at TEXT NOT NULL
);

-- 每个任务只留最新状态和最近成功时间，不存异常原文、上游响应或凭据。
CREATE TABLE IF NOT EXISTS task_status (
    task TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_success_at TEXT,
    lease_until TEXT,
    failures INTEGER NOT NULL DEFAULT 0
);
