DROP INDEX IF EXISTS shuoshuo_status_created_idx;

CREATE INDEX IF NOT EXISTS shuoshuo_status_created_id_idx
ON shuoshuo_posts(status, created_at DESC, id DESC);

ANALYZE shuoshuo_posts;
