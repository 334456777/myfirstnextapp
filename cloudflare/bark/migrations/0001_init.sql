CREATE TABLE IF NOT EXISTS device (
  key TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'ios',
  updated_at INTEGER NOT NULL DEFAULT 0
);
-- APNs 的 provider token 要在各个 isolate 之间共用：Apple 会限制换 token 的频率
CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
