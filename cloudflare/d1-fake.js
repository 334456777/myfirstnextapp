// 测试用：拿 node:sqlite 顶替 D1，只实现用到的几个方法
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");

export function fakeD1(migration) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(migration, "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => db.prepare(sql).run(...args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  return { prepare: (sql) => stmt(sql), raw: db };
}
