import { beforeEach, expect, test } from "vitest";
import { fakeD1 } from "../../d1-fake.js";
import worker, { handle } from "../src/index.js";
import { getPeriod } from "../src/lib/period.js";
import { normalize } from "../src/lib/statement.js";

let env;
const allow = { verify: async () => ({ email: "me@example.com", type: "app" }) };
beforeEach(() => {
  env = { DB: fakeD1(new URL("../migrations/0001_statement.sql", import.meta.url)), ACCESS_TEAM_DOMAIN: "t.example.com", ACCESS_AUD: "aud" };
});
const req = (path, init) => new Request(`https://pay.yusteven.com${path}`, init);
const put = (body, headers = { "Content-Type": "application/json" }) =>
  handle(req("/api/monthly-statement", { method: "PUT", headers, body: typeof body === "string" ? body : JSON.stringify(body) }), env, allow);
const get = () => handle(req("/api/monthly-statement"), env, allow);

test("没有 Access 令牌一律 401，而且不写库", async () => {
  expect((await worker.fetch(req("/"), env)).status).toBe(401);
  const res = await worker.fetch(req("/api/monthly-statement", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meta: {}, transactions: [] }) }), env);
  expect(res.status).toBe(401);
  expect((await res.json()).code).toBe("missing");
  expect(env.DB.raw.prepare("SELECT COUNT(*) n FROM statement").get().n).toBe(0);
});
test("伪造令牌 401；没配 AUD 503", async () => {
  expect((await worker.fetch(req("/", { headers: { "Cf-Access-Jwt-Assertion": "a.b.c" } }), env)).status).toBe(401);
  expect((await worker.fetch(req("/"), { ...env, ACCESS_AUD: "" })).status).toBe(503);
});
test("空库返回空账单和私有响应头", async () => {
  const res = await get();
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("private, no-store, max-age=0");
  expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  expect((await res.json()).transactions).toEqual([]);
});
test("PUT 后 GET 得到归一化数据，重复写只有一行", async () => {
  const res = await put({ meta: { accountNumber: "X", beginningBalance: "100" }, transactions: [{ id: 1, desc: "Rent", amount: "5,000" }] });
  expect(res.status).toBe(200);
  await put({ meta: { accountNumber: "X", beginningBalance: 100 }, transactions: [{ id: 1, desc: "Rent", amount: 5000 }] });
  const body = await (await get()).json();
  expect(body.meta).toEqual({ accountNumber: "X", beginningBalance: 100 });
  expect(body.transactions).toEqual([{ id: 1, desc: "Rent", amount: 5000 }]);
  expect(typeof body.updatedAt).toBe("string");
  expect(env.DB.raw.prepare("SELECT COUNT(*) n FROM statement").get().n).toBe(1);
});
test("垃圾请求体 400，不覆盖已有数据", async () => {
  await put({ meta: {}, transactions: [{ id: 1, desc: "keep", amount: 1 }] });
  for (const bad of ["{oops", "[]", "{}", JSON.stringify({ meta: {} })]) expect((await put(bad)).status).toBe(400);
  expect((await put({ meta: {}, transactions: [] }, { "Content-Type": "text/plain" })).status).toBe(400);
  expect((await (await get()).json()).transactions[0].desc).toBe("keep");
});
test("页面注入状态，</script> 不会逃逸", async () => {
  await put({ meta: {}, transactions: [{ id: 1, desc: "</script><b>$&", amount: 1 }] });
  const res = await handle(req("/"), env, allow);
  const html = await res.text();
  expect(res.headers.get("content-type")).toContain("text/html");
  expect(html).toContain("\\u003c/script\\u003e\\u003cb\\u003e$\\u0026");
  expect(html).not.toContain("</script><b>");
});
test("月份按东京时间算", () => {
  expect(getPeriod(new Date("2026-12-31T14:59:59Z")).monthLabel).toBe("DECEMBER 2026");
  expect(getPeriod(new Date("2026-12-31T15:00:00Z"))).toEqual({ start: "January 1, 2027", end: "January 31, 2027", days: 31, monthLabel: "JANUARY 2027" });
  expect(getPeriod(new Date("2028-02-10T00:00:00Z")).days).toBe(29);
});
test("normalize 容忍坏数据", () => {
  expect(normalize(null).transactions).toEqual([]);
});
