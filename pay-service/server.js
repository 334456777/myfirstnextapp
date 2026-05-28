'use strict';

const express = require('express');
const fs = require('fs/promises');
const path = require('path');

const statement = require('./lib/statement');
const { getPeriod } = require('./lib/period');
const { jsonForScript } = require('./lib/inject');

const PORT = Number(process.env.PORT) || 3003;
const PUBLIC_DIR = path.join(__dirname, 'public');
const INDEX_FILE = path.join(PUBLIC_DIR, 'index.html');

/**
 * Build the Express app without starting it, so tests can drive the routes
 * directly. Side effects (listen) are deferred to the entry point below.
 */
function createApp() {
  const app = express();

  app.use(express.json({ limit: '1mb' }));

  // This is a private, single-user page: never cache, never index.
  app.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Robots-Tag': 'noindex, nofollow',
    });
    next();
  });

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
  createApp().listen(PORT, () => {
    console.log(`[pay-service] listening on port ${PORT}`);
    console.log(`[pay-service] data file: ${statement.dataFile()}`);
  });
}

module.exports = { createApp };
