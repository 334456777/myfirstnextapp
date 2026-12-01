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

  server = createApp({ verifier: { verify: async () => ({ email: 'me@example.com', type: 'app' }) } }).listen(0);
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

// ── Cloudflare Access at the origin ───────────────────────────────────────────

const crypto = require('node:crypto');
const { createAccessVerifier } = require('./lib/access');

test('Access: requests without a valid app token never reach the routes', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
  const team = 'team.cloudflareaccess.com';
  const aud = 'b'.repeat(64);
  const sign = (claims) => {
    const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`;
  };
  const t = Math.floor(Date.now() / 1000);
  const claims = { aud: [aud], email: 'me@example.com', exp: t + 600, iat: t, iss: `https://${team}`, type: 'app' };
  const verifier = createAccessVerifier({ teamDomain: team, aud, fetchKeys: async () => ({ keys: [jwk] }) });

  const srv = createApp({ verifier }).listen(0);
  await new Promise((resolve) => srv.once('listening', resolve));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const hdr = (token) => (token ? { 'Cf-Access-Jwt-Assertion': token } : {});
  try {
    // no token
    let res = await fetch(`${url}/api/monthly-statement`);
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'auth', code: 'missing', message: '缺少 Cloudflare Access 令牌' });
    assert.equal(res.headers.get('cache-control'), 'private, no-store, max-age=0');
    res = await fetch(`${url}/`);
    assert.equal(res.status, 401);
    assert.match(await res.text(), /无法验证身份/);

    // the publicly obtainable login-redirect "meta" token, a wrong aud, an expired token
    for (const bad of [{ type: 'meta' }, { aud: ['c'.repeat(64)] }, { exp: t - 3600 }]) {
      res = await fetch(`${url}/api/monthly-statement`, { headers: hdr(sign({ ...claims, ...bad })) });
      assert.equal(res.status, 401, JSON.stringify(bad));
    }

    // an unauthenticated PUT is rejected before the body is even parsed: nothing is written
    res = await fetch(`${url}/api/monthly-statement`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...hdr(sign({ ...claims, type: 'meta' })) },
      body: JSON.stringify({ meta: {}, transactions: [] }),
    });
    assert.equal(res.status, 401);
    await assert.rejects(() => fs.readFile(dataPath), 'data file must not be created');

    // a valid app token goes through
    res = await fetch(`${url}/api/monthly-statement`, { headers: hdr(sign(claims)) });
    assert.equal(res.status, 200);
    res = await fetch(`${url}/`, { headers: hdr(sign(claims)) });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
  } finally {
    await new Promise((resolve) => { srv.close(resolve); srv.closeAllConnections?.(); });
  }
});

test('Access: without ACCESS_TEAM_DOMAIN / ACCESS_AUD the app fails closed (503)', async () => {
  const srv = createApp({ verifier: createAccessVerifier({ teamDomain: '', aud: '' }) }).listen(0);
  await new Promise((resolve) => srv.once('listening', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/monthly-statement`);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).code, 'config');
  } finally {
    await new Promise((resolve) => { srv.close(resolve); srv.closeAllConnections?.(); });
  }
});
