'use strict';

// Cloudflare Access JWT 校验（源站侧纵深防御）
// pc-service/lib/access.js 与 pay-service/lib/access.js 是同一份代码，改一处要同步另一处。
//
// 源站 443 对公网开放、Cloudflare 直连源站（非 tunnel），任何人知道源站 IP 都能带
// `Host: <本站域名>` 直连、绕过 Access。所以每个请求都必须验证 Access 注入的
// `Cf-Access-Jwt-Assertion`：RS256 签名（团队公钥）+ iss + aud + type=app + 有效期 + email。
//
// 注意 `type === 'app'` 必须检查：未登录访问时 Cloudflare 会在登录跳转 URL 里下发一个
// 同一把私钥签名、aud 也相同的 `type: "meta"` 令牌，任何人都能拿到；只验签名和 aud 会被它骗过。

const crypto = require('node:crypto');

const CLOCK_SKEW_S = 60;            // 允许的时钟偏差
const KEYS_MAX_AGE_MS = 60 * 60e3;  // 公钥缓存 1 小时后刷新
const REFRESH_MIN_GAP_MS = 30e3;    // 两次拉取公钥至少间隔 30 秒（防止无效 kid 刷爆请求）
const FETCH_TIMEOUT_MS = 5000;

class AccessError extends Error {
  /** @param {'config'|'missing'|'invalid'|'keys'|'forbidden'} code */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function b64urlJson(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

/**
 * @param {object} opts
 * @param {string} opts.teamDomain  例如 fftty.cloudflareaccess.com（不含协议）
 * @param {string} opts.aud         Access 应用的 Application Audience (AUD) Tag
 * @param {string[]} [opts.allowedEmails]  非空时只放行这些邮箱（不区分大小写）
 * @param {() => Promise<{keys: object[]}>} [opts.fetchKeys]  测试注入
 * @param {() => number} [opts.now]  毫秒时间戳，测试注入
 */
function createAccessVerifier({ teamDomain, aud, allowedEmails = [], fetchKeys, now = Date.now }) {
  const configured = Boolean(teamDomain && aud);
  const issuer = `https://${teamDomain}`;
  const allow = new Set(allowedEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const certsUrl = `${issuer}/cdn-cgi/access/certs`;

  const doFetch = fetchKeys || (async () => {
    const res = await fetch(certsUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`GET ${certsUrl} → HTTP ${res.status}`);
    return res.json();
  });

  /** @type {Map<string, crypto.KeyObject>} */
  let keys = new Map();
  let fetchedAt = 0;
  let lastAttempt = -Infinity;
  let inflight = null;

  function refresh() {
    if (inflight) return inflight;
    lastAttempt = now();
    inflight = (async () => {
      try {
        const body = await doFetch();
        const next = new Map();
        for (const jwk of body?.keys || []) {
          if (jwk?.kty !== 'RSA' || typeof jwk.kid !== 'string') continue;
          next.set(jwk.kid, crypto.createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' }));
        }
        if (next.size === 0) throw new Error('公钥列表为空');
        keys = next;
        fetchedAt = now();
      } catch (err) {
        // 保留旧公钥继续用；一把都没有时 keyFor 抛 'keys'（失败即拒绝）
        console.error('[access] 获取 Access 公钥失败:', err.message);
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  async function keyFor(kid) {
    const canRetry = now() - lastAttempt >= REFRESH_MIN_GAP_MS;
    const stale = keys.size === 0 || now() - fetchedAt > KEYS_MAX_AGE_MS;
    if ((stale || !keys.has(kid)) && canRetry) await refresh();
    else if (inflight) await inflight;
    if (keys.size === 0) throw new AccessError('keys', '暂时无法获取 Cloudflare Access 公钥');
    const key = keys.get(kid);
    if (!key) throw new AccessError('invalid', '令牌的签名密钥未知');
    return key;
  }

  /**
   * 校验令牌，成功返回 claims，失败抛 AccessError。
   * @param {string|undefined} token
   */
  async function verify(token) {
    if (!configured) throw new AccessError('config', '服务未配置 ACCESS_TEAM_DOMAIN / ACCESS_AUD');
    if (typeof token !== 'string' || token.length === 0) throw new AccessError('missing', '缺少 Cloudflare Access 令牌');
    if (token.length > 16384) throw new AccessError('invalid', '令牌过长');

    const parts = token.split('.');
    if (parts.length !== 3) throw new AccessError('invalid', '令牌格式错误');

    let header, claims;
    try {
      header = b64urlJson(parts[0]);
      claims = b64urlJson(parts[1]);
    } catch {
      throw new AccessError('invalid', '令牌无法解析');
    }
    if (header?.alg !== 'RS256') throw new AccessError('invalid', '令牌算法不受支持');
    if (typeof header.kid !== 'string') throw new AccessError('invalid', '令牌缺少 kid');

    const key = await keyFor(header.kid);
    const signedOk = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      key,
      Buffer.from(parts[2], 'base64url'),
    );
    if (!signedOk) throw new AccessError('invalid', '令牌签名无效');

    if (!claims || typeof claims !== 'object') throw new AccessError('invalid', '令牌内容无效');
    if (claims.type !== 'app') throw new AccessError('invalid', '令牌类型不是应用令牌');
    if (claims.iss !== issuer) throw new AccessError('invalid', '令牌签发方不匹配');
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!auds.includes(aud)) throw new AccessError('invalid', '令牌不属于本应用（aud 不匹配）');

    const t = now() / 1000;
    if (typeof claims.exp !== 'number' || t > claims.exp + CLOCK_SKEW_S) throw new AccessError('invalid', '令牌已过期');
    if (typeof claims.nbf === 'number' && t < claims.nbf - CLOCK_SKEW_S) throw new AccessError('invalid', '令牌尚未生效');

    if (typeof claims.email !== 'string' || !claims.email) throw new AccessError('invalid', '令牌没有邮箱身份');
    if (allow.size > 0 && !allow.has(claims.email.toLowerCase())) {
      throw new AccessError('forbidden', `${claims.email} 不在允许列表中`);
    }
    return claims;
  }

  return { verify, refresh, configured };
}

module.exports = { createAccessVerifier, AccessError };
