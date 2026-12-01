'use strict';

// 调用 /usr/local/bin/pcpower 的控制层
//
// - 所有 pcpower 调用在进程内串行（pcpower 自己也用 flock 互斥；串行化让网页自己的状态轮询
//   不会和按键抢锁）。按键同一时间只允许一个，进行中再来的请求直接拒绝，不排队。
// - 每次按键前先在同一临界区内实时检查一次电脑状态：与用户确认时看到的状态（expect）不一致就不按，
//   防止「页面显示已关机 → 实际已被开机 → 短按反而关机」这类远程误操作。
// - 按键后在服务端持续观察电脑状态（与网页是否打开无关），把「N 秒后上线 / 离线」写进记录。
// - 不提供「中止」：pcpower 在整个脉冲期间持锁，无法插入 STOP。

const { execFile } = require('node:child_process');
const crypto = require('node:crypto');

// 与 pcpower 脚本保持一致（只用于文案和超时估算，真正的按住时长由 pcpower 决定）
const SHORT_MS = 300;
const FORCE_MS = 6000;
const PULSE_MIN_MS = 1;
const PULSE_MAX_MS = 10000;
const HANDSHAKE_MAX_MS = 8 * 500;   // pcpower 等 Uno 就绪：最多 8 次 PING，每次等 0.5 秒
const LONG_PRESS_MS = 4000;         // 按住约 4 秒以上，开着的电脑会被强制断电

const PRESS_ACTIONS = new Set(['short', 'force', 'pulse']);
const ACTIONS = new Set([...PRESS_ACTIONS, 'stop']);
const STATES = new Set(['online', 'offline', 'unknown']);
const STATE_LABEL = { online: '在线', offline: '无响应', unknown: '未知' };
const BUSY_TEXT = '另一个 pcpower 正在运行';   // pcpower 拿不到 flock 时的提示语

function pulseMsOf(action, ms) {
  if (action === 'short') return SHORT_MS;
  if (action === 'force') return FORCE_MS;
  if (action === 'pulse') return ms;
  return null;
}

function argsFor(action, ms) {
  return action === 'pulse' ? ['pulse', String(ms)] : [action];
}

// pcpower 最长运行时间 + 余量，超过即杀掉并记为「超时、结果未知」。
// 脉冲命令：握手 ≤4s，之后等待 WAIT = 整秒(ms)+2 秒（bash SECONDS 是整秒计数，最多再多 1 秒）
function timeoutFor(action, ms) {
  if (action === 'status') return 10_000;
  if (action === 'ping') return HANDSHAKE_MAX_MS + 6_000;
  if (action === 'stop') return HANDSHAKE_MAX_MS + 3_000 + 5_000;
  const wait = Math.floor(pulseMsOf(action, ms) / 1000) + 2;
  return HANDSHAKE_MAX_MS + (wait + 1) * 1000 + 5_000;
}

function labelFor(action, ms, before) {
  switch (action) {
    case 'short':
      if (before === 'offline') return '开机（短按电源键）';
      if (before === 'online') return '关机（短按电源键）';
      return '短按电源键';
    case 'force': return `强制关机（按住 ${FORCE_MS / 1000} 秒）`;
    case 'pulse': return `按住电源键 ${ms} 毫秒`;
    case 'stop': return '松开继电器（STOP）';
    default: return action;
  }
}

/** 运行 pcpower，永不 reject。 */
function run(bin, args, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    execFile(bin, args, {
      timeout: timeoutMs,
      killSignal: 'SIGTERM',
      maxBuffer: 256 * 1024,
      encoding: 'utf8',
      windowsHide: true,
    }, (err, stdout = '', stderr = '') => {
      const base = { stdout, stderr, durationMs: Date.now() - started, exitCode: 0 };
      if (!err) return resolve({ ...base, kind: 'ok' });
      if (err.killed) return resolve({ ...base, kind: 'timeout', exitCode: null });
      if (err.signal) return resolve({ ...base, kind: 'signal', exitCode: null, signal: err.signal });
      if (typeof err.code !== 'number') {
        return resolve({ ...base, kind: 'spawn', exitCode: null, stderr: `${stderr}无法执行 ${bin}：${err.code || err.message}` });
      }
      return resolve({ ...base, kind: 'exit', exitCode: err.code });
    });
  });
}

const outputOf = (r) => `${r.stdout}${r.stderr}`;
const tail = (s, n = 2000) => (s.length > n ? `…${s.slice(-n)}` : s);
const lastLine = (s) => s.trim().split('\n').filter(Boolean).pop() || '';

/**
 * 把 pcpower 的结果归类：outcome + executed（yes/no/unknown）+ 中文说明。
 * 判定依据是 pcpower 源码里的退出码和固定提示语。
 */
function classifyPress(r, timeoutMs) {
  const out = outputOf(r);
  if (r.kind === 'ok') return { outcome: 'ok', executed: 'yes', message: '' };
  if (r.kind === 'timeout') {
    return { outcome: 'timeout', executed: 'unknown', message: `pcpower 超过 ${Math.round(timeoutMs / 1000)} 秒没有结束，已被终止；按键是否执行未知，请看电脑状态` };
  }
  if (r.kind === 'signal') return { outcome: 'error', executed: 'unknown', message: `pcpower 被信号 ${r.signal} 终止，按键是否执行未知` };
  if (r.kind === 'spawn') return { outcome: 'error', executed: 'no', message: lastLine(r.stderr) };
  if (out.includes(BUSY_TEXT)) {
    return { outcome: 'busy', executed: 'no', message: 'pcpower 正被其他进程占用（可能有人在命令行操作），未执行' };
  }
  if (out.includes('没有收到 Uno 的确认')) {
    return { outcome: 'unconfirmed', executed: 'unknown', message: '命令已发出，但 Uno 没有确认；按键可能执行了也可能没有，请看电脑状态' };
  }
  const errLine = out.split('\n').map((l) => l.trim()).find((l) => l.startsWith('ERR'));
  if (errLine) return { outcome: 'error', executed: 'no', message: `Uno 拒绝了命令：${errLine}` };
  // 找不到串口 / 无法设置串口 / Uno 没有响应：都发生在发送命令之前
  return { outcome: 'error', executed: 'no', message: `未执行：${lastLine(out) || `pcpower 退出码 ${r.exitCode}`}` };
}

function parseStatus(r) {
  if (r.kind === 'ok') {
    if (r.stdout.includes('电脑在线')) return { state: 'online', detail: null };
    if (r.stdout.includes('电脑没有回应')) return { state: 'offline', detail: null };
    return { state: 'unknown', detail: `无法识别 pcpower status 的输出：${lastLine(r.stdout) || '（空）'}` };
  }
  if (outputOf(r).includes(BUSY_TEXT)) {
    return { state: 'unknown', detail: 'pcpower 正被其他进程占用（可能有人在命令行操作）' };
  }
  if (r.kind === 'timeout') return { state: 'unknown', detail: 'pcpower status 超时' };
  return { state: 'unknown', detail: lastLine(outputOf(r)) || 'pcpower status 失败' };
}

/** 把 pcpower ping（Uno 连接测试）的结果归类：outcome（ok / busy / timeout / error）+ 说明 */
function classifyPing(r) {
  const text = outputOf(r).trim();
  if (r.kind === 'ok') return { outcome: 'ok', message: lastLine(text) || 'Uno 正常' };
  if (text.includes(BUSY_TEXT)) return { outcome: 'busy', message: 'pcpower 正被其他进程占用，未测试' };
  if (r.kind === 'timeout') return { outcome: 'timeout', message: 'pcpower ping 超时' };
  return { outcome: 'error', message: lastLine(text) || `pcpower 退出码 ${r.exitCode}` };
}

const iso = (ms) => new Date(ms).toISOString();

/** 一次 pcpower 运行写进记录的字段 */
const runFields = (r, startedAt) => ({
  startedAt: iso(startedAt), durationMs: r.durationMs, exitCode: r.exitCode, output: tail(outputOf(r).trim()),
});

/**
 * @param {object} opts
 * @param {string} opts.bin  pcpower 可执行文件路径（必填，测试传 stub）
 * @param {import('./history').History} opts.history
 */
function createController({
  bin,
  history,
  now = Date.now,
  statusTtlMs = 2500,
  // 按键后的冷却，按「按了什么、按之前电脑什么状态」分开（实测：关机约 7 秒 ping 不通，开机 30–80 秒才上线）
  cooldownMs = 5000,            // 确定没按下去（executed: no，如 Uno 没响应）：只防连点
  offCooldownMs = 15_000,       // 关机（短按，按前在线）：ping 不通约 7 秒，再留几秒给断电
  onCooldownMs = 120_000,       // 开机（短按，按前无响应）：观察到上线就提前解锁，最多这么久
  unknownCooldownMs = 90_000,   // 短按但按前状态未知：不知道是开还是关，没法观察，按开机的固定时长
  forceCooldownMs = 30_000,     // 强制关机（及 ≥4 秒的长按）
  watchMs = 5 * 60e3,
  watchIntervalMs = 3000,
  watchConfirmations = 2,
  timeouts = timeoutFor,
  log = console,
}) {
  if (!bin) throw new Error('createController: bin is required');

  let chain = Promise.resolve();
  const exclusive = (fn) => {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
  };

  let pc = { state: 'unknown', checkedAt: null, detail: '尚未检查' };
  let active = null;          // 正在执行的操作
  let cooldownUntil = 0;
  let cooldown = null;        // 当前冷却：{ kind: force/on/off/unknown/retry, totalMs, entryId }
  let watch = null;           // 按键后的状态观察
  let statusInflight = null;
  let stopped = false;

  async function runStatus() {
    const r = await run(bin, ['status'], timeouts('status'));
    pc = { ...parseStatus(r), checkedAt: now() };
    return pc;
  }

  function snapshot() {
    const t = now();
    return {
      pc: { state: pc.state, checkedAt: pc.checkedAt && iso(pc.checkedAt), detail: pc.detail },
      active: active && {
        action: active.action, ms: active.ms, label: active.label,
        startedAt: iso(active.startedAt), entryId: active.entryId,
      },
      cooldownUntil: cooldownUntil > t ? iso(cooldownUntil) : null,
      cooldownKind: cooldownUntil > t ? cooldown.kind : null,           // 页面悬停提示里的原因
      cooldownTotalMs: cooldownUntil > t ? cooldown.totalMs : null,     // 页面画冷却进度条用
      watch: watch && { entryId: watch.entryId, from: watch.from, startedAt: iso(watch.startedAt), maxMs: watchMs },
    };
  }

  /** 返回最新状态快照；缓存未过期或正在按键时不调用 pcpower。 */
  async function checkStatus({ maxAgeMs = statusTtlMs } = {}) {
    if (!active && !stopped && !(pc.checkedAt && now() - pc.checkedAt < maxAgeMs)) {
      if (!statusInflight) {
        statusInflight = exclusive(runStatus).finally(() => { statusInflight = null; });
      }
      await statusInflight;
    }
    return snapshot();
  }

  function endWatch(patch) {
    if (!watch) return;
    clearTimeout(watch.timer);
    const w = watch;
    watch = null;
    history.update(w.entryId, { watch: { ...w.record, ...patch, endedAt: iso(now()) } });
    // 开机后的冷却等的就是这次观察：确认上线就立刻解锁
    if (patch.status === 'changed' && patch.to === 'online' && cooldown?.kind === 'on' && cooldown.entryId === w.entryId) {
      cooldownUntil = Math.min(cooldownUntil, now());
    }
  }

  function startWatch(entryId, from) {
    const startedAt = now();
    const w = { entryId, from, startedAt, timer: null, pending: null, record: { from, startedAt: iso(startedAt) } };
    watch = w;
    history.update(entryId, { watch: { ...w.record, status: 'watching' } });

    const next = () => {
      w.timer = setTimeout(tick, watchIntervalMs);
      w.timer.unref?.();
    };
    const tick = async () => {
      if (watch !== w) return;
      let s = null;
      try {
        s = await checkStatus({ maxAgeMs: Math.min(statusTtlMs, watchIntervalMs - 100) });
      } catch (err) {
        log.error('[pcpower] watch status failed:', err);
      }
      if (watch !== w) return;
      const st = s && !s.active ? s.pc.state : 'unknown';
      if (st !== 'unknown' && st !== from) {
        // 连续 watchConfirmations 次读到新状态才算变化，避免偶发丢一个 ping 被当成关机
        if (!w.pending || w.pending.state !== st) w.pending = { state: st, at: pc.checkedAt, count: 0 };
        w.pending.count += 1;
        if (w.pending.count >= watchConfirmations) {
          endWatch({ status: 'changed', to: st, afterMs: Math.max(0, w.pending.at - startedAt) });
          return;
        }
      } else if (st !== 'unknown') {
        w.pending = null;
      }
      if (now() - startedAt >= watchMs) {
        endWatch({ status: 'unchanged', afterMs: watchMs });
        return;
      }
      next();
    };
    next();
  }

  /** 现在不能操作的原因（服务正在退出 / 另一个操作在执行）；能操作时为 null。verb：执行 / 测试 */
  function blockedReason(verb) {
    if (stopped) return `服务正在重启，未${verb}`;
    if (active) return `另一个操作正在执行（${active.label}），未${verb}`;
    return null;
  }

  /** 不调用 pcpower，直接记一条 rejected */
  function refuse(base, message, extra = {}) {
    return history.append({ ...base, outcome: 'rejected', message, finishedAt: iso(now()), ...extra });
  }

  /**
   * 执行一次按键 / STOP。参数须已由调用方校验。
   * @returns {Promise<{entry: object}>}
   */
  async function press({ action, ms = null, expect = 'unknown', requestId, who }) {
    if (!ACTIONS.has(action)) throw new Error(`invalid action ${action}`);
    const t = now();
    const pulseMs = pulseMsOf(action, ms);
    const entryBase = {
      id: crypto.randomUUID(),
      requestId,
      action,
      ms: pulseMs,
      label: labelFor(action, ms, expect),
      expect,
      requestedAt: iso(t),
      who,
    };

    const notPressed = (message, extra) => ({ entry: refuse({ ...entryBase, executed: 'no' }, message, extra) });
    const blocked = blockedReason('执行');
    if (blocked) return notPressed(blocked);
    if (PRESS_ACTIONS.has(action) && t < cooldownUntil) {
      const s = Math.ceil((cooldownUntil - t) / 1000);
      const total = `${Math.round(cooldown.totalMs / 1000)} 秒`;
      const why = {
        force: `强制关机后 ${total}内不能再按，请 ${s} 秒后再试`,
        on: `开机后要等电脑上线（最多 ${total}）才能再按，请等上线或 ${s} 秒后再试`,
        off: `关机后 ${total}内不能再按，请 ${s} 秒后再试`,
        unknown: `按键时电脑状态未知，${total}内不能再按，请 ${s} 秒后再试`,
      }[cooldown.kind] || `上一次按键刚结束，请 ${s} 秒后再试`;
      return notPressed(`${why}；未执行`, { retryAfterMs: cooldownUntil - t });
    }

    const entry = history.append({ ...entryBase, outcome: 'running', executed: 'unknown', message: '执行中' });
    active = { action, ms: pulseMs, label: entry.label, startedAt: t, entryId: entry.id };
    if (watch) endWatch({ status: 'interrupted', reason: '被新的操作打断' });

    let ran = false;
    let executed = 'unknown';
    let beforeState = 'unknown';
    try {
      const result = await exclusive(async () => {
        const before = await runStatus();
        beforeState = before.state;
        const patch = { before: { state: before.state, checkedAt: iso(before.checkedAt), detail: before.detail } };
        patch.label = labelFor(action, ms, before.state === 'unknown' ? expect : before.state);
        active.label = patch.label;

        if (action !== 'stop' && expect !== 'unknown' && before.state !== 'unknown' && before.state !== expect) {
          return {
            ...patch,
            outcome: 'state-changed',
            executed: 'no',
            message: `电脑状态已变为「${STATE_LABEL[before.state]}」，与确认时看到的「${STATE_LABEL[expect]}」不同，未执行；请确认后重试`,
          };
        }

        const timeoutMs = timeouts(action, ms);
        const startedAt = now();
        ran = true;
        const r = await run(bin, argsFor(action, ms), timeoutMs);
        const c = classifyPress(r, timeoutMs);
        return {
          ...patch,
          ...c,
          message: c.message || (action === 'stop' ? '已松开继电器' : `已执行：${patch.label}`),
          ...runFields(r, startedAt),
        };
      });

      executed = result.executed;
      history.update(entry.id, { ...result, finishedAt: iso(now()) });
      if (PRESS_ACTIONS.has(action) && result.executed !== 'no' && ['online', 'offline'].includes(result.before.state)) {
        startWatch(entry.id, result.before.state);
      }
    } catch (err) {
      log.error('[pcpower] press failed:', err);
      history.update(entry.id, {
        outcome: 'error',
        executed: ran ? 'unknown' : 'no',
        message: `服务内部错误：${err.message}`,
        finishedAt: iso(now()),
      });
    } finally {
      active = null;
      if (ran && PRESS_ACTIONS.has(action)) {
        // 只要可能按下去了（executed 不是 no），按「强制关机 / 开机 / 关机 / 状态未知」分别冷却；
        // 确定没按下去只防连点。开机的冷却在观察到上线时提前结束（见 endWatch）
        const kind = executed === 'no' ? 'retry'
          : pulseMs >= LONG_PRESS_MS ? 'force'
            : beforeState === 'offline' ? 'on'
              : beforeState === 'online' ? 'off' : 'unknown';
        const totalMs = { retry: cooldownMs, force: forceCooldownMs, on: onCooldownMs, off: offCooldownMs, unknown: unknownCooldownMs }[kind];
        cooldown = { kind, totalMs, entryId: entry.id };
        cooldownUntil = now() + totalMs;
      }
    }
    return { entry: history.get(entry.id) };
  }

  /**
   * 测试 Uno 连通性（pcpower ping，不动继电器），结果也写进操作记录（action: 'ping'）。
   * @returns {Promise<{ok: boolean, message: string, entry: object}>}
   */
  async function unoCheck({ who, requestId } = {}) {
    const t = now();
    const base = { id: crypto.randomUUID(), requestId, action: 'ping', ms: null, label: 'Uno 测试', requestedAt: iso(t), who };
    const blocked = blockedReason('测试');
    if (blocked) return { ok: false, message: blocked, entry: refuse(base, blocked) };

    const entry = history.append({ ...base, outcome: 'running', message: '测试中' });
    let patch;
    try {
      const startedAt = now();
      const r = await exclusive(() => run(bin, ['ping'], timeouts('ping')));
      patch = { ...classifyPing(r), ...runFields(r, startedAt) };
    } catch (err) {
      log.error('[pcpower] ping failed:', err);
      patch = { outcome: 'error', message: `服务内部错误：${err.message}` };
    }
    history.update(entry.id, { ...patch, finishedAt: iso(now()) });
    return { ok: patch.outcome === 'ok', message: patch.message, entry: history.get(entry.id) };
  }

  /** 优雅退出：不再接受新操作，等进行中的 pcpower 结束，结束观察。 */
  async function drain() {
    stopped = true;
    await chain;
    if (watch) endWatch({ status: 'interrupted', reason: '服务重启' });
  }

  return { checkStatus, press, unoCheck, drain, snapshot };
}

module.exports = {
  createController,
  // 供校验与测试
  ACTIONS, PRESS_ACTIONS, STATES, SHORT_MS, FORCE_MS, PULSE_MIN_MS, PULSE_MAX_MS,
  timeoutFor, classifyPress, classifyPing, parseStatus, labelFor,
};
