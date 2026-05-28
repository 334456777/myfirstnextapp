'use strict';

const os = require('node:os');
const path = require('node:path');

// E2E runs against a throwaway server on its own port + data file, so it never
// touches the real statement in ../data or a dev server on 3003.
const PORT = 3210;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DATA_PATH = path.join(os.tmpdir(), 'pay-service-e2e', 'statement.json');

// Deterministic fixture written before every test (see beforeEach in the spec).
const SEED = {
  meta: { accountNumber: 'TEST ACCOUNT', beginningBalance: 100000 },
  transactions: [
    { id: 1, desc: 'Rent', amount: 50000 },
    { id: 2, desc: 'Phone', amount: 3000 },
    { id: 3, desc: 'Streaming', amount: 1500 },
  ],
};

module.exports = { PORT, BASE_URL, DATA_PATH, SEED };
