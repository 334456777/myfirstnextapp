'use strict';

// pc-service：pc.yusteven.com，经 Uno 继电器远程按电脑电源键（调用 /usr/local/bin/pcpower）
//
// 零运行时依赖（node:http）。每个请求先校验 Cloudflare Access JWT，校验失败的请求绝不会触发 pcpower。

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { createAccessVerifier, AccessError } = require('./lib/access');
const { createController, ACTIONS, STATES, PULSE_MIN_MS, PULSE_MAX_MS, SHORT_MS, FORCE_MS } = require('./lib/pcpower');
const { History } = require('./lib/history');
const { visitorFrom } = require('./lib/visitor');

const INDEX_FILE = path.join(__dirname, 'public', 'index.html');
const BODY_LIMIT = 4096;
const IDEMPOTENCY_TTL_MS = 10 * 60e3;
const REQUEST_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

// AccessError.code → HTTP 状态：没配置或拉不到公钥是服务端的问题（503），其余是请求没有通过认证
const AUTH_STATUS = { config: 503, keys: 503, missing: 401, invalid: 401, forbidden: 403 };

const COMMON_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { ...COMMON_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

function sendText(res, status, text) {
  res.writeHead(status, { ...COMMON_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

function allowMethod(req, method) {
  if (req.method !== method) throw new HttpError(405, '方法不允许');
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (c) => {
      if (failed) return;
      size += c.length;
      if (size > BODY_LIMIT) {
        failed = true;
        reject(new HttpError(413, '请求体过大'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (failed) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'JSON 格式错误'));
      }
    });
    req.on('error', (err) => { if (!failed) reject(err); });
  });
}

/** 校验 /api/press 请求体，返回规范化参数或抛 400 */
function parsePress(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, '请求体必须是对象');
  const { action, ms, expect = 'unknown', requestId } = body;
  if (!ACTIONS.has(action)) throw new HttpError(400, '未知操作');
  if (typeof requestId !== 'string' || !REQUEST_ID_RE.test(requestId)) throw new HttpError(400, 'requestId 无效');
  if (!STATES.has(expect)) throw new HttpError(400, 'expect 无效');
  if (action === 'pulse') {
    if (!Number.isInteger(ms) || ms < PULSE_MIN_MS || ms > PULSE_MAX_MS) {
      throw new HttpError(400, `按住时长必须是 ${PULSE_MIN_MS}–${PULSE_MAX_MS} 的整数毫秒`);
    }
  } else if (ms !== undefined && ms !== null) {
    throw new HttpError(400, '只有 pulse 可以指定毫秒数');
  }
  return { action, ms: action === 'pulse' ? ms : null, expect, requestId };
}

/**
 * @param {object} deps
 * @param {{verify: (token?: string) => Promise<object>}} deps.verifier
 * @param {ReturnType<typeof createController>} deps.controller
 * @param {History} deps.history
 * @param {string} deps.publicOrigin  允许的 Origin，例如 https://pc.yusteven.com
 * @param {string} [deps.indexHtml]
 * @param {Console} [deps.log]
 */
function createHandler({ verifier, controller, history, publicOrigin, indexHtml, log = console }) {
  const page = indexHtml ?? fs.readFileSync(INDEX_FILE, 'utf8');
  /** @type {Map<string, {at: number, action: string, promise: Promise<object>}>} */
  const seen = new Map();

  function remember(requestId, action, promise) {
    const t = Date.now();
    for (const [k, v] of seen) if (t - v.at > IDEMPOTENCY_TTL_MS) seen.delete(k);
    seen.set(requestId, { at: t, action, promise });
  }

  function sendAuthError(req, res, err) {
    const status = AUTH_STATUS[err.code] || 401;
    log.warn(`[auth] ${status} ${err.code}: ${err.message} ip=${req.headers['cf-connecting-ip'] || req.socket.remoteAddress} ${req.method} ${req.url}`);
    if (req.url.startsWith('/api/')) return sendJson(res, status, { error: 'auth', code: err.code, message: err.message });
    return sendText(res, status, `无法验证身份：${err.message}\n请通过 ${publicOrigin} 访问并完成 Cloudflare Access 登录。\n`);
  }

  /** 所有 POST 接口的公共检查（方法、Origin、Content-Type，防 CSRF），返回解析后的 JSON 请求体 */
  function readPost(req) {
    allowMethod(req, 'POST');
    if (req.headers.origin !== publicOrigin) throw new HttpError(403, '来源不被允许');
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
      throw new HttpError(415, '只接受 application/json');
    }
    return readJson(req);
  }

  async function route(req, res, url, who) {
    const { pathname } = url;

    if (pathname === '/') {
      allowMethod(req, 'GET');
      const nonce = crypto.randomBytes(16).toString('base64');
      res.writeHead(200, {
        ...COMMON_HEADERS,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': [
          "default-src 'none'",
          `script-src 'nonce-${nonce}'`,
          `style-src 'nonce-${nonce}'`,
          'img-src data:',
          "connect-src 'self'",
          "base-uri 'none'",
          "form-action 'none'",
          "frame-ancestors 'none'",
        ].join('; '),
      });
      return res.end(page.replaceAll('__CSP_NONCE__', nonce));
    }

    if (pathname === '/api/state') {
      allowMethod(req, 'GET');
      const snap = await controller.checkStatus();
      const body = {
        serverTime: new Date().toISOString(),
        me: who,
        ...snap,
        limits: { shortMs: SHORT_MS, forceMs: FORCE_MS, pulseMinMs: PULSE_MIN_MS, pulseMaxMs: PULSE_MAX_MS },
        historyVersion: history.version,
      };
      if (url.searchParams.get('hv') !== String(history.version)) body.history = history.list(50);
      return sendJson(res, 200, body);
    }

    if (pathname === '/api/press') {
      const p = parsePress(await readPost(req));

      // 幂等：网络中断后用同一 requestId 重试，不会再按一次。
      // 先看内存（同一进程里还在执行的也能等到同一个结果），再看落盘的操作记录（服务重启过也不会重复按）
      const prev = seen.get(p.requestId);
      if (prev) {
        if (prev.action !== p.action) throw new HttpError(409, 'requestId 已用于其他操作');
        const result = await prev.promise;
        return sendJson(res, 200, { ...result, replayed: true });
      }
      const stored = history.findByRequestId(p.requestId);
      if (stored) {
        if (stored.action !== p.action) throw new HttpError(409, 'requestId 已用于其他操作');
        return sendJson(res, 200, { entry: stored, replayed: true });
      }
      const promise = controller.press({ ...p, who });
      remember(p.requestId, p.action, promise);
      const result = await promise;
      log.log(JSON.stringify({ event: 'press', entry: result.entry }));
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/uno-check') {
      await readPost(req);
      const r = await controller.unoCheck({ who });
      log.log(JSON.stringify({ event: 'uno-check', ok: r.ok, message: r.message, email: who.email, ip: who.ip }));
      return sendJson(res, 200, r);
    }

    if (pathname === '/api/history/clear') {
      await readPost(req);
      // 按键进行中不清空：那条记录还要写结果
      if (controller.snapshot().active) throw new HttpError(409, '有操作正在执行，稍后再清空');
      const removed = await history.clear();
      log.log(JSON.stringify({ event: 'history-clear', removed, email: who.email, ip: who.ip }));
      return sendJson(res, 200, { ok: true, removed });
    }

    throw new HttpError(404, '未找到');
  }

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      let claims;
      try {
        claims = await verifier.verify(req.headers['cf-access-jwt-assertion']);
      } catch (err) {
        if (err instanceof AccessError) return sendAuthError(req, res, err);
        throw err;
      }
      await route(req, res, url, visitorFrom(req, claims));
    } catch (err) {
      if (res.headersSent) {
        log.error('[http] error after headers sent:', err);
        res.destroy();
        return;
      }
      if (err instanceof HttpError) {
        if (err.status === 413) res.setHeader('Connection', 'close');
        return req.url.startsWith('/api/')
          ? sendJson(res, err.status, { error: 'request', message: err.message })
          : sendText(res, err.status, `${err.message}\n`);
      }
      log.error('[http] unhandled:', err);
      return sendJson(res, 500, { error: 'internal', message: '服务内部错误' });
    }
  };
}

async function main() {
  // 本地 .env（不入库）：ACCESS_AUD、ALLOWED_EMAILS；已存在的环境变量优先
  try {
    process.loadEnvFile(path.join(__dirname, '.env'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const env = process.env;
  const port = Number(env.PORT) || 3004;
  const host = env.HOST || '127.0.0.1';
  const bin = env.PCPOWER_BIN || '/usr/local/bin/pcpower';
  const publicOrigin = env.PUBLIC_ORIGIN || 'https://pc.yusteven.com';
  const historyPath = env.HISTORY_PATH || path.join(__dirname, 'data', 'history.json');
  const allowedEmails = (env.ALLOWED_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean);

  const verifier = createAccessVerifier({ teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD, allowedEmails });
  if (!verifier.configured) {
    console.error('[pc-service] 未配置 ACCESS_TEAM_DOMAIN / ACCESS_AUD：所有请求都会返回 503，不会调用 pcpower');
  } else {
    verifier.refresh(); // 预取公钥（失败不致命，首个请求会重试）
  }
  if (allowedEmails.length === 0) console.warn('[pc-service] 未设置 ALLOWED_EMAILS：放行所有通过 Access 的身份');

  const history = await new History(historyPath).load();
  const controller = createController({ bin, history });
  const server = http.createServer(createHandler({ verifier, controller, history, publicOrigin }));
  server.requestTimeout = 60_000;

  server.listen(port, host, () => {
    console.log(`[pc-service] listening on http://${host}:${port}  pcpower=${bin}  history=${historyPath}`);
  });

  let closing = false;
  const shutdown = async (sig) => {
    if (closing) return;
    closing = true;
    console.log(`[pc-service] ${sig}：等待进行中的操作结束后退出`);
    const hard = setTimeout(() => process.exit(1), 25_000);
    hard.unref();
    server.close();
    await controller.drain();
    await history.flush();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[pc-service] 启动失败:', err);
    process.exit(1);
  });
}

module.exports = { createHandler, parsePress };
