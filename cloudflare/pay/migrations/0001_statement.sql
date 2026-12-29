-- 整份账单存成一行 JSON，与原来的 monthly-statement.json 同构
CREATE TABLE IF NOT EXISTS statement (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
