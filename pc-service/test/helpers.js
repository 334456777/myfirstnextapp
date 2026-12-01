'use strict';

// 测试辅助：所有测试只用 fixtures/fake-pcpower，绝不调用真实的 /usr/local/bin/pcpower。

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const FAKE_PCPOWER = path.join(__dirname, 'fixtures', 'fake-pcpower');
const REAL_PCPOWER = '/usr/local/bin/pcpower';
if (path.resolve(FAKE_PCPOWER) === REAL_PCPOWER) throw new Error('测试绝不能使用真实 pcpower');

/** 新建临时目录并把假 pcpower 的环境变量指向它；返回读写工具 */
function fakeEnv({ state = 'off', mode = 'ok' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-service-test-'));
  const logFile = path.join(dir, 'calls.log');
  const stateFile = path.join(dir, 'state');
  fs.writeFileSync(stateFile, state);
  process.env.FAKE_PCPOWER_LOG = logFile;
  process.env.FAKE_PCPOWER_STATE = stateFile;
  process.env.FAKE_PCPOWER_MODE = mode;
  delete process.env.FAKE_PCPOWER_SLEEP;
  return {
    dir,
    historyFile: path.join(dir, 'history.json'),
    calls: () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean) : []),
    setMode: (m) => { process.env.FAKE_PCPOWER_MODE = m; },
    setState: (s) => fs.writeFileSync(stateFile, s),
    state: () => fs.readFileSync(stateFile, 'utf8'),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
  };
}

const silentLog = { log() {}, warn() {}, error() {} };

let seq = 0;
/** 每次调用都不同的 requestId */
const rid = () => `req-${Date.now()}-${++seq}`;

/** 生成测试用的 Access 签名密钥与签发函数 */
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

module.exports = { FAKE_PCPOWER, fakeEnv, silentLog, rid, accessKeys, appClaims, TEAM, AUD };
