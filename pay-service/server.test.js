'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('node:os');
const path = require('node:path');

const { createApp } = require('./server');

let server;
let base;
let dir;
let dataPath;

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pay-srv-'));
  dataPath = path.join(dir, 'statement.json');
  process.env.MONTHLY_STATEMENT_DATA_PATH = dataPath;

  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections?.(); // don't let pooled fetch sockets hang close()
  });
  delete process.env.MONTHLY_STATEMENT_DATA_PATH;
  await fs.rm(dir, { recursive: true, force: true });
});

// Start each test from a known-empty data file.
beforeEach(async () => {
  await fs.rm(dataPath, { force: true });
});

const putJson = (body) =>
  fetch(`${base}/api/monthly-statement`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

test('GET /api/monthly-statement returns an empty statement and private headers', async () => {
  const res = await fetch(`${base}/api/monthly-statement`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  const body = await res.json();
  assert.deepEqual(body.transactions, []);
});

test('PUT then GET round-trips normalized data', async () => {
  const put = await putJson({
    meta: { accountNumber: 'X', beginningBalance: '100' },
    transactions: [{ id: 1, desc: 'Rent', amount: '5,000' }],
  });
  assert.equal(put.status, 200);
  const saved = await put.json();
  assert.equal(saved.meta.beginningBalance, 100);
  assert.equal(saved.transactions[0].amount, 5000);
  assert.ok(saved.updatedAt);

  const got = await (await fetch(`${base}/api/monthly-statement`)).json();
  assert.deepEqual(got, saved);
});

test('PUT rejects a malformed body with 400 and writes nothing', async () => {
  const res = await putJson({ meta: {} }); // missing transactions
  assert.equal(res.status, 400);
  await assert.rejects(() => fs.readFile(dataPath), 'data file must not be created');
});

test('GET / injects state and escapes dangerous characters', async () => {
  await putJson({
    meta: { accountNumber: 'A&B', beginningBalance: 1 },
    transactions: [{ id: 1, desc: 'x</script>', amount: 2 }],
  });

  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);

  const html = await res.text();
  const match = html.match(/<script id="initial-state"[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(match, 'injection block present');
  assert.ok(!match[1].includes('</script>'), 'no raw </script> inside injected JSON');

  const injected = JSON.parse(match[1]);
  assert.equal(injected.transactions[0].desc, 'x</script>'); // recovered intact
  assert.equal(injected.meta.accountNumber, 'A&B');
  assert.ok(injected.period && injected.period.days >= 28, 'period was injected');
});

test('an unknown non-API path returns the app HTML (SPA entry)', async () => {
  const res = await fetch(`${base}/whatever`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
});
