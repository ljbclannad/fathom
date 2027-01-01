-- 只接收迁移后的目标。已提交记录随文章删除，避免管理员与定时任务重复推送。
CREATE TABLE indexnow_queue (
    host TEXT NOT NULL,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    submitted_at TEXT,
    PRIMARY KEY (host, item_id)
);
CREATE INDEX idx_indexnow_pending ON indexnow_queue(host, attempts) WHERE submitted_at IS NULL;

-- 同一站点的手动与定时请求共用租约和冷却期，时间为毫秒。
CREATE TABLE indexnow_sites (
    host TEXT PRIMARY KEY,
    lease_token TEXT,
    lease_until INTEGER NOT NULL DEFAULT 0,
    next_allowed_at INTEGER NOT NULL DEFAULT 0,
    failures INTEGER NOT NULL DEFAULT 0
);

-- 只记录可公开的错误分类。同一抓取轮次用相同标识，避免按时间猜测是否同因。
ALTER TABLE task_status ADD COLUMN issue TEXT;
ALTER TABLE task_status ADD COLUMN run_id TEXT;
UPDATE task_status SET issue = 'history' WHERE task = 'indexNow' AND status = 'partial';
