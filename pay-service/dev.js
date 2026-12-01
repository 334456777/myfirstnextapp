'use strict';

// Local development / E2E entry: same app, but Cloudflare Access verification is
// replaced by a fixed identity. Listens on 127.0.0.1 only. Never run this in
// production — production uses `node server.js` (pm2), which verifies the
// Access JWT on every request.

const { createApp } = require('./server');
const statement = require('./lib/statement');

const PORT = Number(process.env.PORT) || 3213; // 3003 is the production pay-service on this host
const devVerifier = { verify: async () => ({ email: 'dev@localhost', type: 'app' }) };

createApp({ verifier: devVerifier }).listen(PORT, '127.0.0.1', () => {
  console.log(`[pay-service dev] http://127.0.0.1:${PORT}  (Access check skipped)`);
  console.log(`[pay-service dev] data file: ${statement.dataFile()}`);
});
