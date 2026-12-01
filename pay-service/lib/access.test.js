'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createAccessVerifier, AccessError } = require('./access');

// 与 pc-service/test/access.test.js 相同的用例（pay 的测试与源码同目录，测试密钥工具内联在这里）
function accessKeys(kid = 'test-kid') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  const sign = (payload, header = {}) => {
    const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT', ...header })).toString('base64url');
    const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const s = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url');
    return `${h}.${p}.${s}`;
  };
  return { jwk, sign };
}
const TEAM = 'team.cloudflareaccess.com';
const AUD = 'a'.repeat(64);
function appClaims(over = {}) {
  const t = Math.floor(Date.now() / 1000);
  return {
    aud: [AUD], email: 'me@example.com', exp: t + 3600, iat: t, nbf: t,
    iss: `https://${TEAM}`, type: 'app', identity_nonce: 'x', sub: 'u1', country: 'JP', ...over,
  };
}

const k1 = accessKeys('kid-1');
const k2 = accessKeys('kid-2');

function verifier(opts = {}) {
  let fetches = 0;
  const v = createAccessVerifier({
    teamDomain: TEAM,
    aud: AUD,
    fetchKeys: async () => { fetches += 1; return { keys: opts.keys ? opts.keys() : [k1.jwk] }; },
    ...opts,
  });
  return Object.assign(v, { fetches: () => fetches });
}

async function rejects(p, code) {
  await assert.rejects(p, (err) => err instanceof AccessError && err.code === code);
}

test('有效的应用令牌通过，返回 claims', async () => {
  const claims = await verifier().verify(k1.sign(appClaims()));
  assert.equal(claims.email, 'me@example.com');
});

test('aud 为字符串时也能匹配', async () => {
  await verifier().verify(k1.sign(appClaims({ aud: AUD })));
});

test('未配置 team/aud：一律拒绝（config）', async () => {
  const v = createAccessVerifier({ teamDomain: TEAM, aud: '', fetchKeys: async () => ({ keys: [k1.jwk] }) });
  assert.equal(v.configured, false);
  await rejects(v.verify(k1.sign(appClaims())), 'config');
});

test('缺少令牌 → missing', async () => {
  await rejects(verifier().verify(undefined), 'missing');
  await rejects(verifier().verify(''), 'missing');
});

test('Cloudflare 登录跳转里的 meta 令牌（同私钥、同 aud）必须被拒绝', async () => {
  const meta = { type: 'meta', aud: AUD, hostname: 'pc.yusteven.com', exp: Math.floor(Date.now() / 1000) + 300 };
  await rejects(verifier().verify(k1.sign(meta)), 'invalid');
});

test('aud / iss 不匹配被拒绝', async () => {
  await rejects(verifier().verify(k1.sign(appClaims({ aud: ['b'.repeat(64)] }))), 'invalid');
  await rejects(verifier().verify(k1.sign(appClaims({ iss: 'https://evil.cloudflareaccess.com' }))), 'invalid');
});

test('过期 / 未生效被拒绝（允许 60 秒时钟偏差）', async () => {
  const t = Math.floor(Date.now() / 1000);
  await rejects(verifier().verify(k1.sign(appClaims({ exp: t - 120 }))), 'invalid');
  await verifier().verify(k1.sign(appClaims({ exp: t - 30 })));
  await rejects(verifier().verify(k1.sign(appClaims({ nbf: t + 600 }))), 'invalid');
  await rejects(verifier().verify(k1.sign(appClaims({ exp: undefined }))), 'invalid');
});

test('签名被篡改 / 用别的私钥签 / alg 不是 RS256 被拒绝', async () => {
  const good = k1.sign(appClaims());
  const [h, , s] = good.split('.');
  const forgedPayload = Buffer.from(JSON.stringify(appClaims({ email: 'attacker@example.com' }))).toString('base64url');
  await rejects(verifier().verify(`${h}.${forgedPayload}.${s}`), 'invalid');

  // 别的私钥但冒用 kid-1
  const other = accessKeys('kid-1');
  await rejects(verifier().verify(other.sign(appClaims())), 'invalid');

  const none = `${Buffer.from(JSON.stringify({ alg: 'none', kid: 'kid-1' })).toString('base64url')}.${forgedPayload}.`;
  await rejects(verifier().verify(none), 'invalid');
  await rejects(verifier().verify(k1.sign(appClaims(), { alg: 'HS256' })), 'invalid');
  await rejects(verifier().verify('not-a-jwt'), 'invalid');
  await rejects(verifier().verify('a.b.c'), 'invalid');
});

test('没有邮箱的令牌被拒绝', async () => {
  await rejects(verifier().verify(k1.sign(appClaims({ email: undefined }))), 'invalid');
});

test('邮箱白名单：不区分大小写；不在名单 → forbidden', async () => {
  const v = verifier({ allowedEmails: ['Me@Example.com'] });
  await v.verify(k1.sign(appClaims({ email: 'ME@example.COM' })));
  await rejects(v.verify(k1.sign(appClaims({ email: 'other@example.com' }))), 'forbidden');
});

test('密钥轮换：遇到未知 kid 会重新拉取公钥', async () => {
  let rotated = false;
  const v = verifier({ keys: () => (rotated ? [k1.jwk, k2.jwk] : [k1.jwk]) });
  await v.verify(k1.sign(appClaims()));
  assert.equal(v.fetches(), 1);
  rotated = true;
  // 30 秒内不重复拉取：用可控时钟
  const t0 = Date.now();
  let now = t0;
  const v2 = createAccessVerifier({
    teamDomain: TEAM, aud: AUD, now: () => now,
    fetchKeys: async () => ({ keys: rotated ? [k1.jwk, k2.jwk] : [k1.jwk] }),
  });
  rotated = false;
  await v2.verify(k1.sign(appClaims()));
  rotated = true;
  await rejects(v2.verify(k2.sign(appClaims())), 'invalid'); // 刚拉过，不重拉
  now = t0 + 31_000;
  await v2.verify(k2.sign(appClaims()));                     // 过了 30 秒，重拉后通过
});

test('拉取公钥失败且没有缓存 → keys（失败即拒绝）；之后恢复', async () => {
  let fail = true;
  let now = Date.now();
  const v = createAccessVerifier({
    teamDomain: TEAM, aud: AUD, now: () => now,
    fetchKeys: async () => { if (fail) throw new Error('network down'); return { keys: [k1.jwk] }; },
  });
  const origError = console.error;
  console.error = () => {};
  try {
    await rejects(v.verify(k1.sign(appClaims())), 'keys');
    fail = false;
    now += 31_000;
    await v.verify(k1.sign(appClaims()));
  } finally {
    console.error = origError;
  }
});
