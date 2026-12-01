'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { createHandler } = require('../server');
const { createAccessVerifier } = require('../lib/access');
const { createController } = require('../lib/pcpower');
const { History } = require('../lib/history');
const { FAKE_PCPOWER, fakeEnv, silentLog, rid, accessKeys, appClaims, TEAM, AUD } = require('./helpers');

const ORIGIN = 'https://pc.example.test';
const keys = accessKeys('kid-1');
const token = keys.sign(appClaims());

/**
 * 在 env 的记录文件上启动一个服务实例：新的控制器和内存去重表，相当于一次进程启动。
 * req(path, { body }) 默认带有效的 Access 令牌和 Cloudflare 访问者头；有 body 时发 POST。
 */
async function serve(env, { aud = AUD } = {}) {
  const history = await new History(env.historyFile, { log: silentLog }).load();
  const controller = createController({
    bin: FAKE_PCPOWER, history, log: silentLog,
    cooldownMs: 0, offCooldownMs: 0, onCooldownMs: 0, unknownCooldownMs: 0, forceCooldownMs: 0,
    statusTtlMs: 0, watchIntervalMs: 60_000,
  });
  const verifier = createAccessVerifier({ teamDomain: TEAM, aud, fetchKeys: async () => ({ keys: [keys.jwk] }) });
  const server = http.createServer(createHandler({ verifier, controller, history, publicOrigin: ORIGIN, log: silentLog }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  const req = (urlPath, { method, body, headers = {}, auth = true } = {}) => fetch(base + urlPath, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(auth ? { 'Cf-Access-Jwt-Assertion': token } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json', Origin: ORIGIN } : {}),
      'CF-Connecting-IP': '203.0.113.7',
      'CF-IPCountry': 'JP',
      'CF-IPCity': Buffer.from('Zürich', 'utf8').toString('latin1'),
      ...headers,
    },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  const close = async () => {
    await controller.drain();
    await history.flush();
    server.close();
  };
  return { history, req, close };
}

/** 新的假 pcpower 环境和一个服务实例；boot() 在同一个记录文件上再启动一个实例（模拟服务重启） */
async function start(t, envOpts = { state: 'off' }, serveOpts = {}) {
  const env = fakeEnv(envOpts);
  const instances = [];
  t.after(async () => {
    for (const s of instances) await s.close();
    env.cleanup();
  });
  const boot = async (opts = {}) => {
    const s = await serve(env, opts);
    instances.push(s);
    return s;
  };
  return { env, boot, ...(await boot(serveOpts)) };
}

test('没有 / 无效 Access 令牌：401，且绝不调用 pcpower', async (t) => {
  const { env, req } = await start(t);
  for (const path of ['/', '/api/state']) {
    const r = await req(path, { auth: false });
    assert.equal(r.status, 401, path);
  }
  const r1 = await req('/api/press', { auth: false, body: { action: 'short', expect: 'offline', requestId: rid() } });
  assert.equal(r1.status, 401);
  const r2 = await req('/api/press', {
    body: { action: 'short', expect: 'offline', requestId: rid() },
    headers: { 'Cf-Access-Jwt-Assertion': accessKeys('kid-1').sign(appClaims()) }, // 别的私钥伪造
  });
  assert.equal(r2.status, 401);
  assert.deepEqual(env.calls(), []);
});

test('页面：带 nonce 的 CSP、禁止缓存与嵌入', async (t) => {
  const { req } = await start(t);
  const r = await req('/');
  assert.equal(r.status, 200);
  const csp = r.headers.get('content-security-policy');
  const nonce = csp.match(/'nonce-([^']+)'/)[1];
  const html = await r.text();
  assert.ok(html.includes(`<script nonce="${nonce}">`));
  assert.ok(html.includes(`<style nonce="${nonce}">`));
  assert.ok(!html.includes('__CSP_NONCE__'));
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(r.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
});

test('/api/state：状态 + 访问者信息 + 记录版本', async (t) => {
  const { req } = await start(t, { state: 'on' });
  const r = await req('/api/state');
  assert.equal(r.status, 200);
  const s = await r.json();
  assert.equal(s.pc.state, 'online');
  assert.equal(s.me.email, 'me@example.com');
  assert.equal(s.me.ip, '203.0.113.7');
  assert.equal(s.me.city, 'Zürich');
  assert.deepEqual(s.history, []);
  const again = await (await req(`/api/state?hv=${s.historyVersion}`)).json();
  assert.equal(again.history, undefined, '版本没变就不重复下发记录');
});

test('按键：成功、记录访问者、幂等重放不会再按一次', async (t) => {
  const { env, req } = await start(t);
  const requestId = rid();
  const body = { action: 'short', expect: 'offline', requestId };
  const r = await req('/api/press', { body });
  assert.equal(r.status, 200);
  const { entry } = await r.json();
  assert.equal(entry.outcome, 'ok');
  assert.equal(entry.who.email, 'me@example.com');
  assert.equal(entry.who.ip, '203.0.113.7');
  assert.equal(entry.who.country, 'JP');

  const replay = await (await req('/api/press', { body })).json();
  assert.equal(replay.replayed, true);
  assert.equal(replay.entry.id, entry.id);
  assert.deepEqual(env.calls(), ['status', 'short'], '只按了一次');

  const conflict = await req('/api/press', { body: { ...body, action: 'force' } });
  assert.equal(conflict.status, 409);
});

test('服务重启后用同一 requestId 重试：从落盘的记录里认出来，不会再按一次', async (t) => {
  const { env, history, req, boot } = await start(t);
  const body = { action: 'short', expect: 'offline', requestId: rid() };
  const first = await (await req('/api/press', { body })).json();
  assert.equal(first.entry.outcome, 'ok');
  await history.flush();
  assert.deepEqual(env.calls(), ['status', 'short']);

  const restarted = await boot();
  const r = await restarted.req('/api/press', { body });
  assert.equal(r.status, 200);
  const replay = await r.json();
  assert.equal(replay.replayed, true);
  assert.equal(replay.entry.id, first.entry.id);
  // 同一个 requestId 换成别的操作：拒绝
  const other = await restarted.req('/api/press', { body: { ...body, action: 'force', expect: 'online' } });
  assert.equal(other.status, 409);
  assert.deepEqual(env.calls(), ['status', 'short'], '重启后没有再调用 pcpower');
});

test('并发重复请求（同一 requestId）也只按一次', async (t) => {
  const { env, req } = await start(t);
  process.env.FAKE_PCPOWER_SLEEP = '1';
  const body = { action: 'pulse', ms: 300, expect: 'offline', requestId: rid() };
  const [a, b] = await Promise.all([req('/api/press', { body }), req('/api/press', { body })]);
  const [ja, jb] = [await a.json(), await b.json()];
  assert.equal(ja.entry.id, jb.entry.id);
  assert.deepEqual(env.calls(), ['status', 'pulse 300']);
});

test('POST 防护：Origin、Content-Type、体积、参数校验', async (t) => {
  const { env, req } = await start(t);
  const ok = { action: 'short', expect: 'offline', requestId: rid() };

  assert.equal((await req('/api/press', { body: ok, headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await req('/api/press', { body: ok, headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await req('/api/press', { body: 'x'.repeat(5000) })).status, 413);
  assert.equal((await req('/api/press', { body: '{bad json' })).status, 400);

  const bad = [
    { ...ok, action: 'reboot' },
    { ...ok, requestId: 'short' },
    { ...ok, requestId: 'has spaces in it' },
    { ...ok, expect: 'maybe' },
    { ...ok, ms: 500 },
    { ...ok, action: 'pulse', ms: 0 },
    { ...ok, action: 'pulse', ms: 10001 },
    { ...ok, action: 'pulse', ms: 1.5 },
    { ...ok, action: 'pulse', ms: '300' },
    { ...ok, action: 'pulse' },
    [],
    null,
  ];
  for (const b of bad) {
    const r = await req('/api/press', { body: b });
    assert.equal(r.status, 400, JSON.stringify(b));
  }
  assert.equal((await req('/api/press')).status, 405);
  assert.equal((await req('/api/nope')).status, 404);
  assert.deepEqual(env.calls(), [], '被拒绝的请求不调用 pcpower');
});

test('Uno 测试：调用 pcpower ping，并写进操作记录（含访问者）', async (t) => {
  const { env, history, req } = await start(t);
  const r = await (await req('/api/uno-check', { body: {} })).json();
  assert.equal(r.ok, true);
  assert.match(r.message, /PONG/);
  assert.deepEqual(env.calls(), ['ping']);
  const [e] = history.list();
  assert.equal(e.action, 'ping');
  assert.equal(e.label, 'Uno 测试');
  assert.equal(e.outcome, 'ok');
  assert.match(e.message, /PONG/);
  assert.equal(e.who.ip, '203.0.113.7');
  assert.ok(e.finishedAt && typeof e.durationMs === 'number');
  assert.equal(r.entry.id, e.id);
});

test('Uno 测试失败也记录：Uno 无响应 → error；pcpower 被占用 → busy', async (t) => {
  const { env, history, req } = await start(t);
  env.setMode('nouno');
  const r1 = await (await req('/api/uno-check', { body: {} })).json();
  assert.equal(r1.ok, false);
  assert.equal(history.list()[0].outcome, 'error');
  env.setMode('busy');
  const r2 = await (await req('/api/uno-check', { body: {} })).json();
  assert.equal(r2.ok, false);
  assert.equal(history.list()[0].outcome, 'busy');
  assert.equal(history.list().length, 2);
});

test('清空记录：要求 POST + Origin，清空前另存备份；按键进行中拒绝', async (t) => {
  const { env, history, req } = await start(t);
  await (await req('/api/press', { body: { action: 'short', expect: 'offline', requestId: rid() } })).json();
  assert.equal(history.list().length, 1);

  assert.equal((await req('/api/history/clear')).status, 405);   // GET 不行
  const noOrigin = await req('/api/history/clear', { body: {}, headers: { Origin: 'https://evil.example' } });
  assert.equal(noOrigin.status, 403);
  assert.equal((await req('/api/history/clear', { body: {}, auth: false })).status, 401);
  assert.equal(history.list().length, 1);

  const v = history.version;
  const r = await req('/api/history/clear', { body: {} });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, removed: 1 });
  assert.equal(history.list().length, 0);
  assert.ok(history.version > v);
  assert.deepEqual(JSON.parse(fs.readFileSync(env.historyFile, 'utf8')), []);
  assert.equal(JSON.parse(fs.readFileSync(`${env.historyFile}.cleared`, 'utf8')).length, 1, '清掉的记录进了备份');

  // 按键进行中：拒绝
  process.env.FAKE_PCPOWER_SLEEP = '1';
  const pressing = req('/api/press', { body: { action: 'short', expect: 'online', requestId: rid() } });
  await new Promise((res) => setTimeout(res, 300));
  const busy = await req('/api/history/clear', { body: {} });
  assert.equal(busy.status, 409);
  await (await pressing).json();
  delete process.env.FAKE_PCPOWER_SLEEP;
  assert.equal(history.list().length, 1);
});

test('未配置 AUD：503，不调用 pcpower', async (t) => {
  const { env, req } = await start(t, { state: 'off' }, { aud: '' });
  assert.equal((await req('/api/state')).status, 503);
  assert.deepEqual(env.calls(), []);
});
