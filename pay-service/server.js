'use strict';

const express = require('express');
const fs = require('fs/promises');
const path = require('path');

const statement = require('./lib/statement');
const { getPeriod } = require('./lib/period');
const { jsonForScript } = require('./lib/inject');
const { createAccessVerifier, AccessError } = require('./lib/access');

const PORT = Number(process.env.PORT) || 3003;
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const INDEX_FILE = path.join(PUBLIC_DIR, 'index.html');

const AUTH_STATUS = { config: 503, keys: 503, missing: 401, invalid: 401, forbidden: 403 };

/** Production verifier: ACCESS_TEAM_DOMAIN + ACCESS_AUD from the environment (see ecosystem.config.js). */
function verifierFromEnv(env = process.env) {
  return createAccessVerifier({ teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD });
}

/**
 * Build the Express app without starting it, so tests can drive the routes
 * directly. Side effects (listen) are deferred to the entry point below.
 *
 * @param {object} [deps]
 * @param {{verify: (token?: string) => Promise<object>}} [deps.verifier]
 *   Cloudflare Access JWT verifier. Defaults to the env-configured one, which
 *   fails closed (503) when ACCESS_TEAM_DOMAIN / ACCESS_AUD are missing.
 *   Only tests and dev.js inject a permissive one.
 */
function createApp({ verifier = verifierFromEnv() } = {}) {
  const app = express();

  // This is a private, single-user page: never cache, never index.
  app.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Robots-Tag': 'noindex, nofollow',
    });
    next();
  });

  // Cloudflare Access, verified at the origin. The origin's 443 is reachable
  // from the internet and Cloudflare connects to it directly (no tunnel), so
  // anyone who knows the origin IP could send `Host: pay.yusteven.com` and
  // skip Access. Every request must carry a valid Access app token.
  app.use(async (req, res, next) => {
    try {
      req.access = await verifier.verify(req.get('cf-access-jwt-assertion'));
      next();
    } catch (err) {
      if (!(err instanceof AccessError)) return next(err);
      const status = AUTH_STATUS[err.code] || 401;
      const ip = req.get('cf-connecting-ip') || req.socket.remoteAddress;
      console.warn(`[auth] ${status} ${err.code}: ${err.message} ip=${ip} ${req.method} ${req.originalUrl}`);
      if (req.path.startsWith('/api/')) {
        return res.status(status).json({ error: 'auth', code: err.code, message: err.message });
      }
      res.status(status).type('text/plain; charset=utf-8')
        .send(`无法验证身份：${err.message}\n请通过 https://pay.yusteven.com 访问并完成 Cloudflare Access 登录。\n`);
    }
  });

  app.use(express.json({ limit: '1mb' }));

  // ── API ──────────────────────────────────────────────────────────────────────

  app.get('/api/monthly-statement', async (_req, res) => {
    try {
      res.json(await statement.read());
    } catch (err) {
      console.error('GET /api/monthly-statement:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/monthly-statement', async (req, res) => {
    if (!statement.isWritable(req.body)) {
      return res.status(400).json({ error: 'Invalid request body' });
    }
    try {
      res.json(await statement.write(req.body));
    } catch (err) {
      console.error('PUT /api/monthly-statement:', err);
      res.status(500).json({ error: 'Save failed' });
    }
  });

  // ── Page (single self-contained HTML, state injected for a zero-roundtrip,
  //    flicker-free first paint — no separate CSS/JS requests) ─────────────────

  app.get('*', async (_req, res) => {
    try {
      const [html, data] = await Promise.all([
        fs.readFile(INDEX_FILE, 'utf-8'),
        statement.readOrEmpty(),
      ]);
      const initialState = { ...data, period: getPeriod() };
      res.send(html.replace('__INITIAL_STATE__', jsonForScript(initialState)));
    } catch (err) {
      console.error('Failed to render index:', err);
      res.status(500).send('Internal server error');
    }
  });

  return app;
}

// Start only when run directly (`node server.js`), not when imported by tests.
if (require.main === module) {
  const verifier = verifierFromEnv();
  if (!verifier.configured) {
    console.warn('[pay-service] ACCESS_TEAM_DOMAIN / ACCESS_AUD not set: every request will get 503');
  }
  createApp({ verifier }).listen(PORT, HOST, () => {
    console.log(`[pay-service] listening on ${HOST}:${PORT}`);
    console.log(`[pay-service] data file: ${statement.dataFile()}`);
  });
}

module.exports = { createApp };
