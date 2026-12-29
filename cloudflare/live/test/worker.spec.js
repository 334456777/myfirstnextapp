import { afterEach, expect, test, vi } from "vitest";
import worker from "../src/index.js";

const U = "https://live.yusteven.com";
const go = (path, init) => worker.fetch(new Request(U + path, init));
const upstream = (fn) => vi.stubGlobal("fetch", vi.fn(fn));
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const isOffline = async (r) => (await r.text()).includes("owncast_ready");

test("首页没有 cookie 时直接给离线页，不回源", async () => {
  upstream(async () => new Response("x"));
  const r = await go("/");
  expect(r.status).toBe(200);
  expect(r.headers.get("cache-control")).toBe("no-store");
  expect(r.headers.get("x-robots-tag")).toBe("noindex");
  expect(await isOffline(r)).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});

test("首页带 cookie 时进入 Owncast，并清掉 cookie、保留原有 Set-Cookie", async () => {
  upstream(async () => new Response("owncast", { headers: { "Set-Cookie": "a=1", "Cache-Control": "max-age=9" } }));
  const r = await go("/", { headers: { cookie: "x=1; owncast_ready=1" } });
  expect(await r.text()).toBe("owncast");
  expect(r.headers.get("cache-control")).toBe("no-store");
  expect(r.headers.getSetCookie()).toEqual(["a=1", expect.stringMatching(/^owncast_ready=; .*Max-Age=0/)]);
});

test.each([502, 503, 504, 521, 522, 530])("后端 %i：页面是 503 离线页", async (code) => {
  upstream(async () => new Response("err", { status: code }));
  for (const r of [await go("/admin/"), await go("/", { headers: { cookie: "owncast_ready=1" } })]) {
    expect(r.status).toBe(503);
    expect(r.headers.get("retry-after")).toBe("30");
    expect(r.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    expect(await isOffline(r)).toBe(true);
  }
  const s = await go("/api/status");
  expect(s.status).toBe(503);
  expect(await s.json()).toEqual({ error: "unavailable" });
});

test("状态接口原样转发真实状态", async () => {
  upstream(async () => Response.json({ online: true }));
  const r = await go("/api/status");
  expect(r.status).toBe(200);
  expect(r.headers.get("cache-control")).toBe("no-store");
  expect(await r.json()).toEqual({ online: true });
});

test("状态接口超时返回 503", async () => {
  vi.useFakeTimers();
  upstream((_, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))));
  const p = go("/api/status");
  await vi.advanceTimersByTimeAsync(2_600);
  expect((await p).status).toBe(503);
});

test("404、401、500、重定向不会变成离线页", async () => {
  for (const code of [404, 401, 500, 302]) {
    upstream(async () => new Response(null, { status: code, headers: { location: "/x" } }));
    expect((await go("/any")).status).toBe(code);
  }
});

test("普通请求拿到的就是回源的响应对象（WebSocket 需要）", async () => {
  const res = new Response("ws");
  upstream(async () => res);
  expect(await go("/ws")).toBe(res);
});

test("/offline 永远是离线页", async () => {
  const r = await go("/offline");
  expect(r.status).toBe(200);
  expect(await isOffline(r)).toBe(true);
});
