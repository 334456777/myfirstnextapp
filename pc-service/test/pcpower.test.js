'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createController, timeoutFor, classifyPress, classifyPing } = require('../lib/pcpower');
const { History } = require('../lib/history');
const { FAKE_PCPOWER, fakeEnv, silentLog, rid } = require('./helpers');

const who = { email: 'me@example.com', ip: '203.0.113.7', country: 'JP', city: 'Tokyo' };
const NO_COOLDOWN = { cooldownMs: 0, offCooldownMs: 0, onCooldownMs: 0, unknownCooldownMs: 0, forceCooldownMs: 0 };

async function setup(envOpts, ctlOpts = {}) {
  const env = fakeEnv(envOpts);
  const history = await new History(env.historyFile, { log: silentLog }).load();
  const ctl = createController({
    bin: FAKE_PCPOWER, history, log: silentLog,
    // 观察默认放慢，免得定时器里的 status 调用干扰其他用例对调用序列的断言
    ...NO_COOLDOWN, watchIntervalMs: 60_000, watchMs: 2000, statusTtlMs: 0,
    ...ctlOpts,
  });
  // 清理前先停掉观察、等记录写完，否则异步写入会和删除临时目录竞争（ENOTEMPTY）
  const removeDir = env.cleanup;
  env.cleanup = async () => { await ctl.drain(); await history.flush(); removeDir(); };
  return { env, history, ctl };
}

const waitFor = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('waitFor timeout');
};

test('createController 必须显式传入 bin（防止误用真实 pcpower）', () => {
  assert.throws(() => createController({ history: {} }), /bin is required/);
});

test('状态：解析 pcpower status 的在线 / 无响应 / 无法识别', async (t) => {
  const { env, ctl } = await setup({ state: 'on' });
  t.after(env.cleanup);
  assert.equal((await ctl.checkStatus()).pc.state, 'online');
  env.setState('off');
  assert.equal((await ctl.checkStatus()).pc.state, 'offline');
  env.setMode('garbled');
  const s = await ctl.checkStatus();
  assert.equal(s.pc.state, 'unknown');
  assert.match(s.pc.detail, /无法识别/);
  env.setMode('busy');
  assert.match((await ctl.checkStatus()).pc.detail, /其他进程占用/);
});

test('状态缓存：TTL 内不重复调用 pcpower，并发请求合并', async (t) => {
  const { env, ctl } = await setup({ state: 'on' }, { statusTtlMs: 60_000 });
  t.after(env.cleanup);
  await Promise.all([ctl.checkStatus(), ctl.checkStatus(), ctl.checkStatus()]);
  await ctl.checkStatus();
  assert.deepEqual(env.calls(), ['status']);
});

test('开机：先实时查状态再短按，记录完整，并观察到上线', async (t) => {
  const { env, ctl, history } = await setup({ state: 'off' }, { watchIntervalMs: 50 });
  t.after(env.cleanup);
  const { entry } = await ctl.press({ action: 'short', expect: 'offline', requestId: rid(), who });
  assert.deepEqual(env.calls(), ['status', 'short']);
  assert.equal(entry.outcome, 'ok');
  assert.equal(entry.executed, 'yes');
  assert.equal(entry.label, '开机（短按电源键）');
  assert.equal(entry.before.state, 'offline');
  assert.equal(entry.ms, 300);
  assert.deepEqual(entry.who, who);
  assert.match(entry.output, /OK PULSE 300/);
  assert.ok(entry.requestedAt && entry.startedAt && entry.finishedAt);

  // 服务端观察：连续 2 次读到在线才记「已上线」
  const done = await waitFor(() => history.get(entry.id).watch?.status === 'changed' && history.get(entry.id));
  assert.equal(done.watch.from, 'offline');
  assert.equal(done.watch.to, 'online');
  assert.ok(done.watch.afterMs >= 0);
  assert.equal(ctl.snapshot().watch, null);
});

test('状态已变化（确认时看到无响应，执行前发现已在线）→ 不按', async (t) => {
  const { env, ctl } = await setup({ state: 'on' });
  t.after(env.cleanup);
  const { entry } = await ctl.press({ action: 'short', expect: 'offline', requestId: rid(), who });
  assert.equal(entry.outcome, 'state-changed');
  assert.equal(entry.executed, 'no');
  assert.deepEqual(env.calls(), ['status'], '只查了状态，没有按键');
  assert.equal(env.state(), 'on');
});

test('expect 为 unknown 时不做状态比对', async (t) => {
  const { env, ctl } = await setup({ state: 'on' });
  t.after(env.cleanup);
  const { entry } = await ctl.press({ action: 'short', expect: 'unknown', requestId: rid(), who });
  assert.equal(entry.outcome, 'ok');
  assert.equal(entry.label, '关机（短按电源键）');
});

test('强制关机与自定义时长传给 pcpower 的参数正确', async (t) => {
  const { env, ctl } = await setup({ state: 'on' });
  t.after(env.cleanup);
  const a = await ctl.press({ action: 'force', expect: 'online', requestId: rid(), who });
  assert.equal(a.entry.ms, 6000);
  env.setState('on');
  const b = await ctl.press({ action: 'pulse', ms: 1234, expect: 'online', requestId: rid(), who });
  assert.equal(b.entry.ms, 1234);
  assert.equal(b.entry.label, '按住电源键 1234 毫秒');
  assert.deepEqual(env.calls(), ['status', 'force', 'status', 'pulse 1234']);
});

test('STOP 不受 expect 影响', async (t) => {
  const { env, ctl } = await setup({ state: 'on' });
  t.after(env.cleanup);
  const { entry } = await ctl.press({ action: 'stop', expect: 'offline', requestId: rid(), who });
  assert.equal(entry.outcome, 'ok');
  assert.equal(entry.message, '已松开继电器');
  assert.deepEqual(env.calls(), ['status', 'stop']);
});

test('同时只允许一个操作：进行中再来的请求直接拒绝、不排队', async (t) => {
  const { env, ctl } = await setup({ state: 'off' });
  t.after(env.cleanup);
  process.env.FAKE_PCPOWER_SLEEP = '1';
  const first = ctl.press({ action: 'pulse', ms: 400, expect: 'offline', requestId: rid(), who });
  const second = await ctl.press({ action: 'short', expect: 'offline', requestId: rid(), who });
  assert.equal(second.entry.outcome, 'rejected');
  assert.match(second.entry.message, /另一个操作正在执行/);
  assert.equal((await first).entry.outcome, 'ok');
  assert.deepEqual(env.calls(), ['status', 'pulse 400']);
});

test('按键期间状态查询不调用 pcpower，返回 active', async (t) => {
  const { env, ctl } = await setup({ state: 'off' });
  t.after(env.cleanup);
  process.env.FAKE_PCPOWER_SLEEP = '1';
  const p = ctl.press({ action: 'pulse', ms: 300, expect: 'offline', requestId: rid(), who });
  const s = await ctl.checkStatus();
  assert.equal(s.active.action, 'pulse');
  await p;
  assert.deepEqual(env.calls(), ['status', 'pulse 300']);
});

// 传 undefined 让控制器用默认冷却时长（setup 默认全关掉）
const DEFAULT_COOLDOWN = Object.fromEntries(Object.keys(NO_COOLDOWN).map((k) => [k, undefined]));
const leftMs = (snap) => Date.parse(snap.cooldownUntil) - Date.now();

test('冷却：按键刚结束时再按被拒绝；STOP 不受冷却限制', async (t) => {
  const { env, ctl } = await setup({ state: 'off' }, DEFAULT_COOLDOWN);
  t.after(env.cleanup);
  await ctl.press({ action: 'short', expect: 'offline', requestId: rid(), who });
  const r = await ctl.press({ action: 'short', expect: 'online', requestId: rid(), who });
  assert.equal(r.entry.outcome, 'rejected');
  assert.match(r.entry.message, /秒后再试/);
  assert.ok(ctl.snapshot().cooldownUntil);
  const s = await ctl.press({ action: 'stop', requestId: rid(), who });
  assert.equal(s.entry.outcome, 'ok');
});

test('强制关机后冷却 30 秒，快照标明是强制关机造成的', async (t) => {
  const { env, ctl } = await setup({ state: 'on' }, DEFAULT_COOLDOWN);
  t.after(env.cleanup);
  const f = await ctl.press({ action: 'force', expect: 'online', requestId: rid(), who });
  assert.equal(f.entry.outcome, 'ok');
  const snap = ctl.snapshot();
  assert.equal(snap.cooldownKind, 'force');
  assert.equal(snap.cooldownTotalMs, 30_000);
  assert.ok(leftMs(snap) > 25_000 && leftMs(snap) <= 30_000, `cooldown left ${leftMs(snap)}`);
  const r = await ctl.press({ action: 'short', expect: 'offline', requestId: rid(), who });
  assert.equal(r.entry.outcome, 'rejected');
  assert.match(r.entry.message, /强制关机后 30 秒内不能再按，请 \d+ 秒后再试；未执行/);
  assert.equal((await ctl.press({ action: 'stop', requestId: rid(), who })).entry.outcome, 'ok');
  assert.deepEqual(env.calls(), ['status', 'force', 'status', 'stop']); // 被冷却拒绝的短按没有调用 pcpower
});

test('关机（短按，按前在线）冷却 15 秒；长按 ≥4 秒按强制关机算', async (t) => {
  const { env, ctl } = await setup({ state: 'on' }, DEFAULT_COOLDOWN);
  t.after(env.cleanup);
  await ctl.press({ action: 'short', expect: 'online', requestId: rid(), who });
  const snap = ctl.snapshot();
  assert.equal(snap.cooldownKind, 'off');
  assert.equal(snap.cooldownTotalMs, 15_000);
  assert.ok(leftMs(snap) > 10_000 && leftMs(snap) <= 15_000, `cooldown left ${leftMs(snap)}`);
  const r = await ctl.press({ action: 'short', expect: 'offline', requestId: rid(), who });
  assert.match(r.entry.message, /关机后 15 秒内不能再按，请 \d+ 秒后再试；未执行/);

  const { env: env2, ctl: ctl2 } = await setup({ state: 'on' }, DEFAULT_COOLDOWN);
  t.after(env2.cleanup);
  await ctl2.press({ action: 'pulse', ms: 4000, expect: 'online', requestId: rid(), who });
  assert.equal(ctl2.snapshot().cooldownKind, 'force');
  assert.equal(ctl2.snapshot().cooldownTotalMs, 30_000);
});

test('开机（短按，按前无响应）：冷却到观察到上线为止', async (t) => {
  const { env, ctl, history } = await setup({ state: 'off' }, { ...DEFAULT_COOLDOWN, watchIntervalMs: 30 });
  t.after(env.cleanup);
  const { entry } = await ctl.press({ action: 'short', expect: 'offline', requestId: rid(), who });
  const snap = ctl.snapshot();
  assert.equal(snap.cooldownKind, 'on');
  assert.equal(snap.cooldownTotalMs, 120_000);
  const r = await ctl.press({ action: 'short', expect: 'online', requestId: rid(), who });
  assert.match(r.entry.message, /开机后要等电脑上线（最多 120 秒）才能再按，请等上线或 \d+ 秒后再试；未执行/);
  await waitFor(() => !ctl.snapshot().cooldownUntil);
  assert.equal(history.get(entry.id).watch.to, 'online');
  assert.equal(ctl.snapshot().cooldownKind, null);
  assert.equal((await ctl.press({ action: 'short', expect: 'online', requestId: rid(), who })).entry.outcome, 'ok');
});

test('开机后一直没上线：冷却到上限为止', async (t) => {
  const { env, ctl, history } = await setup({ state: 'off' }, { onCooldownMs: 300, watchIntervalMs: 30 });
  t.after(env.cleanup);
  const { entry } = await ctl.press({ action: 'short', expect: 'offline', requestId: rid(), who });
  env.setState('off');   // 按了但没开起来
  assert.equal(ctl.snapshot().cooldownKind, 'on');
  await waitFor(() => !ctl.snapshot().cooldownUntil);
  assert.equal(history.get(entry.id).watch.status, 'watching');
});

test('短按时状态未知：没法观察，固定冷却 90 秒', async (t) => {
  const { env, ctl } = await setup({ state: 'off', mode: 'garbled' }, DEFAULT_COOLDOWN);
  t.after(env.cleanup);
  const p = await ctl.press({ action: 'short', expect: 'unknown', requestId: rid(), who });
  assert.equal(p.entry.outcome, 'ok');
  assert.equal(p.entry.before.state, 'unknown');
  const snap = ctl.snapshot();
  assert.equal(snap.cooldownKind, 'unknown');
  assert.equal(snap.cooldownTotalMs, 90_000);
  assert.equal(snap.watch, null);
});

test('确定没按下去（Uno 无响应）时只防连点 5 秒', async (t) => {
  const { env, ctl } = await setup({ state: 'on', mode: 'nouno' }, DEFAULT_COOLDOWN);
  t.after(env.cleanup);
  const f = await ctl.press({ action: 'force', expect: 'online', requestId: rid(), who });
  assert.equal(f.entry.executed, 'no');
  const snap = ctl.snapshot();
  assert.equal(snap.cooldownKind, 'retry');
  assert.equal(snap.cooldownTotalMs, 5_000);
  assert.ok(leftMs(snap) <= 5_000);
});

test('状态不符被拒绝时不进入冷却', async (t) => {
  const { env, ctl } = await setup({ state: 'on' }, DEFAULT_COOLDOWN);
  t.after(env.cleanup);
  await ctl.press({ action: 'short', expect: 'offline', requestId: rid(), who });
  const r = await ctl.press({ action: 'short', expect: 'online', requestId: rid(), who });
  assert.equal(r.entry.outcome, 'ok');
});

test('失败分类：占用 / 找不到串口 / Uno 无响应 / Uno 未确认 / Uno 报错', async (t) => {
  const { env, ctl } = await setup({ state: 'off' });
  t.after(env.cleanup);
  const cases = [
    ['noserial', 'error', 'no', /找不到串口/],
    ['nouno', 'error', 'no', /Uno 没有响应/],
    ['noack', 'unconfirmed', 'unknown', /没有确认/],
    ['unoerr', 'error', 'no', /ERR BAD/],
  ];
  for (const [mode, outcome, executed, msg] of cases) {
    env.setMode('ok');
    env.setState('off');
    await ctl.checkStatus({ maxAgeMs: 0 });
    // status 走 ok 模式，按键走失败模式：用 expect unknown 跳过状态比对
    env.setMode(mode);
    const { entry } = await ctl.press({ action: 'short', expect: 'unknown', requestId: rid(), who });
    assert.equal(entry.outcome, outcome, mode);
    assert.equal(entry.executed, executed, mode);
    assert.match(entry.message, msg, mode);
  }
  env.setMode('busy');
  const { entry } = await ctl.press({ action: 'short', expect: 'unknown', requestId: rid(), who });
  assert.equal(entry.outcome, 'busy');
  assert.equal(entry.executed, 'no');
});

test('超时：杀掉 pcpower，记为结果未知', async (t) => {
  const { env, ctl } = await setup({ state: 'off', mode: 'hang' }, { timeouts: () => 300 });
  t.after(env.cleanup);
  const { entry } = await ctl.press({ action: 'short', expect: 'unknown', requestId: rid(), who });
  assert.equal(entry.outcome, 'timeout');
  assert.equal(entry.executed, 'unknown');
});

test('找不到可执行文件 → 错误、未执行', async (t) => {
  const { env, ctl } = await setup({}, { bin: '/nonexistent/pcpower' });
  t.after(env.cleanup);
  const { entry } = await ctl.press({ action: 'short', expect: 'unknown', requestId: rid(), who });
  assert.equal(entry.outcome, 'error');
  assert.equal(entry.executed, 'no');
});

test('观察：单次读数抖动不算变化；超时记为未变化', async (t) => {
  const { env, ctl, history } = await setup({ state: 'on' }, { watchMs: 1500, watchIntervalMs: 200 });
  t.after(env.cleanup);
  const { entry } = await ctl.press({ action: 'pulse', ms: 100, expect: 'online', requestId: rid(), who });
  env.setState('on');                     // 撤销 stub 的状态切换：电脑「仍在线」
  env.setState('off');                    // 制造一次抖动：恰好读到一次无响应
  await waitFor(() => ctl.snapshot().pc.state === 'offline');
  env.setState('on');
  const done = await waitFor(() => ['changed', 'unchanged'].includes(history.get(entry.id).watch?.status) && history.get(entry.id), 4000);
  assert.equal(done.watch.status, 'unchanged');
});

test('新操作打断进行中的观察', async (t) => {
  const { env, ctl, history } = await setup({ state: 'off' }, { watchMs: 60_000, watchIntervalMs: 1000 });
  t.after(env.cleanup);
  const a = await ctl.press({ action: 'short', expect: 'offline', requestId: rid(), who });
  assert.equal(history.get(a.entry.id).watch.status, 'watching');
  await ctl.press({ action: 'stop', requestId: rid(), who });
  assert.equal(history.get(a.entry.id).watch.status, 'interrupted');
});

test('drain 后拒绝新操作', async (t) => {
  const { env, ctl } = await setup({ state: 'off' });
  t.after(env.cleanup);
  await ctl.drain();
  const { entry } = await ctl.press({ action: 'short', expect: 'offline', requestId: rid(), who });
  assert.equal(entry.outcome, 'rejected');
  assert.deepEqual(env.calls(), []);
});

test('Uno 测试：按键进行中或 drain 后不调用 pcpower，记一条 rejected', async (t) => {
  const { env, ctl, history } = await setup({ state: 'off' });
  t.after(env.cleanup);
  process.env.FAKE_PCPOWER_SLEEP = '1';
  const pressing = ctl.press({ action: 'pulse', ms: 300, expect: 'offline', requestId: rid(), who });
  const busy = await ctl.unoCheck({ who });
  assert.equal(busy.ok, false);
  assert.match(busy.message, /另一个操作正在执行.*未测试/);
  assert.equal(busy.entry.outcome, 'rejected');
  assert.equal(busy.entry.executed, undefined);
  await pressing;
  await ctl.drain();
  const stopped = await ctl.unoCheck({ who });
  assert.equal(stopped.message, '服务正在重启，未测试');
  assert.deepEqual(env.calls(), ['status', 'pulse 300']);
  assert.equal(history.list().filter((e) => e.action === 'ping').length, 2);
});

test('记录持久化：重启后读回；中断的 running 记为结果未知', async (t) => {
  const { env, ctl, history } = await setup({ state: 'off' });
  t.after(env.cleanup);
  await ctl.press({ action: 'short', expect: 'offline', requestId: rid(), who });
  history.append({ id: 'x', outcome: 'running', executed: 'unknown' });
  await history.flush();
  const again = await new History(env.historyFile, { log: silentLog }).load();
  const list = again.list();
  assert.equal(list.length, 2);
  assert.equal(list[0].outcome, 'error');
  assert.equal(list[0].executed, 'unknown');
  assert.equal(list[1].outcome, 'ok');
});

test('超时估算覆盖 pcpower 最长运行时间', () => {
  // force：握手 4s + WAIT 8s（+1s 整秒误差）+ 余量
  assert.ok(timeoutFor('force') >= 4000 + 9000);
  assert.ok(timeoutFor('pulse', 10000) >= 4000 + 13000);
  assert.ok(timeoutFor('pulse', 10000) < 60_000, '必须小于 nginx proxy_read_timeout');
});

test('classifyPress：退出码 0 即成功', () => {
  assert.equal(classifyPress({ kind: 'ok', stdout: 'OK PULSE 300\n', stderr: '' }, 1000).outcome, 'ok');
});

test('classifyPing：通过 / 占用 / 超时 / 失败', () => {
  const r = (kind, stdout, stderr = '', exitCode = kind === 'exit' ? 1 : null) => ({ kind, stdout, stderr, exitCode });
  assert.deepEqual(classifyPing(r('ok', 'Uno 正常（PONG）\n')), { outcome: 'ok', message: 'Uno 正常（PONG）' });
  assert.equal(classifyPing(r('exit', '', '另一个 pcpower 正在运行\n')).outcome, 'busy');
  assert.equal(classifyPing(r('timeout', '')).outcome, 'timeout');
  assert.deepEqual(classifyPing(r('exit', '', 'Uno 没有响应，检查接线、串口和固件\n')),
    { outcome: 'error', message: 'Uno 没有响应，检查接线、串口和固件' });
  assert.deepEqual(classifyPing(r('exit', '')), { outcome: 'error', message: 'pcpower 退出码 1' });
});
