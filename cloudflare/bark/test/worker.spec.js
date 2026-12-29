import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fakeD1 } from "../../d1-fake.js";
import { buildPayload } from "../src/apns.js";
import { newKey } from "../src/db.js";
import worker from "../src/index.js";
import { buildMessage } from "../src/push.js";

let env, sent, apns;
beforeEach(async () => {
  const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", privateKey)).toString("base64");
  env = { DB: fakeD1(new URL("../migrations/0001_init.sql", import.meta.url)), APNS_PRIVATE_KEY: `-----BEGIN PRIVATE KEY-----\n${der}\n-----END PRIVATE KEY-----` };
  env.DB.raw.exec("INSERT INTO device VALUES ('KEY1','tok1','ios',0),('WATCH','tok2','watchos',0)");
  sent = [];
  apns = () => new Response(null, { status: 200 });
  vi.stubGlobal("fetch", async (url, init) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return apns();
  });
});
afterEach(() => vi.unstubAllGlobals());
const call = (path, init) => worker.fetch(new Request(`https://bark.yusteven.com${path}`, init), env);
const post = (path, body) => call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("健康检查和 info", async () => {
  expect(await (await call("/")).text()).toBe("ok");
  expect(await (await call("/healthz")).text()).toBe("ok");
  expect((await (await call("/ping")).json()).message).toBe("pong");
  expect((await (await call("/info")).json()).devices).toBe(2);
});
test("GET 路径推送：标题、副标题、正文、查询参数", async () => {
  expect((await call("/KEY1/%E6%A0%87%E9%A2%98/sub/a%2Fb+c?group=g1&isArchive=1&sound=bell")).status).toBe(200);
  const { url, headers, body } = sent[0];
  expect(url).toBe("https://api.push.apple.com/3/device/tok1");
  expect(headers["apns-topic"]).toBe("me.fin.bark");
  expect(headers["apns-push-type"]).toBe("alert");
  expect(headers.authorization.split(".")).toHaveLength(3);
  expect(body.aps.alert).toEqual({ title: "标题", subtitle: "sub", body: "a/b c" });
  expect(body.aps.sound).toBe("bell.caf");
  expect(body.aps["thread-id"]).toBe("g1");
  expect(body.isarchive).toBe("1");
});
test("POST 表单和 JSON，路径优先于请求体", async () => {
  await call("/KEY1", { method: "POST", body: new URLSearchParams({ title: "t", body: "b", device_key: "nope" }) });
  await post("/push", { device_key: "WATCH", body: "hi", badge: 3, id: "x1" });
  expect(sent[0].body.aps.alert).toEqual({ title: "t", body: "b" });
  expect(sent[1].headers["apns-topic"]).toBe("me.fin.bark.watch");
  expect(sent[1].headers["apns-collapse-id"]).toBe("x1");
  expect(sent[1].body.badge).toBe("3");
});
test("批量推送逐个返回结果", async () => {
  const body = await (await post("/push", { device_keys: ["KEY1", "none"], body: "hi" })).json();
  expect(body.data.map((r) => r.code)).toEqual([200, 400]);
});
test("未知设备 400，且不会调用 APNs", async () => {
  const res = await call("/favicon.ico");
  expect(res.status).toBe(400);
  expect((await res.json()).message).toContain("failed to get [favicon.ico] device token from database");
  expect(sent).toHaveLength(0);
});
test("BadDeviceToken 清空 token；其他错误保留", async () => {
  apns = () => Response.json({ reason: "TooManyRequests" }, { status: 429 });
  expect((await call("/KEY1/x")).status).toBe(500);
  expect((await call("/register/KEY1")).status).toBe(200);
  apns = () => Response.json({ reason: "BadDeviceToken" }, { status: 400 });
  expect((await (await call("/KEY1/x")).json()).message).toBe("push failed: BadDeviceToken");
  expect((await call("/register/KEY1")).status).toBe(400);
});
test("注册：旧 key 更新，未知 key 换新", async () => {
  const a = await (await call("/register?devicetoken=new1&key=KEY1")).json();
  expect(a.data.key).toBe("KEY1");
  const b = await (await post("/register", { device_token: "new2", device_key: "unknown" })).json();
  expect(b.data.key).not.toBe("unknown");
  expect(b.data.key).toMatch(/^[2-9A-HJ-NP-Za-km-z]{22}$/);
  expect((await call("/register")).status).toBe(400);
  expect((await call(`/register?devicetoken=${"x".repeat(161)}`)).status).toBe(400);
  expect((await post("/register", { device_token: "t", device_type: "tv" })).status).toBe(400);
});
test("APNs token 只签一次并存库共用", async () => {
  await call("/KEY1/a");
  await call("/KEY1/b");
  expect(sent[0].headers.authorization).toBe(sent[1].headers.authorization);
});
test("空消息和静默删除", () => {
  expect(buildMessage({ device_key: "k" }).body).toBe("Empty Message");
  const p = buildPayload(buildMessage({ device_key: "k", id: "1", delete: "1" }));
  expect(p.aps).toEqual({ "mutable-content": 1, "content-available": 1 });
});
test("MCP：握手、列工具、调用", async () => {
  const rpc = async (path, method, params) => (await post(path, { jsonrpc: "2.0", id: 1, method, params })).json();
  expect((await rpc("/mcp", "initialize", { protocolVersion: "2025-06-18" })).result.protocolVersion).toBe("2025-06-18");
  expect((await rpc("/mcp", "tools/list")).result.tools[0].inputSchema.required).toEqual(["device_key"]);
  expect((await rpc("/mcp/KEY1", "tools/call", { name: "notify", arguments: { body: "x" } })).result.content[0].text).toBe("Notification sent successfully");
  expect((await rpc("/mcp", "tools/call", { name: "notify", arguments: { body: "x" } })).result.isError).toBe(true);
  expect((await call("/mcp")).status).toBe(405);
});
test("跨域：预检 204，响应带 *", async () => {
  const pre = await call("/push", { method: "OPTIONS", headers: { Origin: "https://a.b", "Access-Control-Request-Method": "POST" } });
  expect(pre.status).toBe(204);
  expect((await call("/ping", { headers: { Origin: "https://a.b" } })).headers.get("access-control-allow-origin")).toBe("*");
});
test("5 段以上 404；newKey 不重复", async () => {
  expect((await call("/a/b/c/d/e")).status).toBe(404);
  expect(new Set(Array.from({ length: 200 }, newKey)).size).toBe(200);
});
