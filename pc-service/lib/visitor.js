'use strict';

// 从 Cloudflare 注入的请求头提取访问者信息（只在 Access 令牌校验通过后调用）。
//
// - cf-connecting-ip / cf-ipcountry：Cloudflare 默认就有
// - cf-ipcity / cf-region / cf-iplatitude 等：需在 Cloudflare 开启
//   Rules → Settings → Managed Transforms →「Add visitor location headers」
// 位置来自 IP 地理库，是城市级的近似值（移动网络、VPN、iCloud 专用代理下可能偏差较大）。

const MAX_LEN = 200;

// Node 按 latin1 解码请求头；城市名等可能是 UTF-8 字节（如 Zürich），尽量还原
function fixUtf8(s) {
  if (!/[\x80-\xff]/.test(s)) return s;
  const u = Buffer.from(s, 'latin1').toString('utf8');
  return u.includes('�') ? s : u;
}

function header(req, name, max = MAX_LEN) {
  const v = req.headers[name];
  if (typeof v !== 'string' || v === '') return null;
  return fixUtf8(v).slice(0, max);
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {{email?: string, country?: string}} claims  已校验的 Access claims
 */
function visitorFrom(req, claims) {
  return {
    email: claims.email || null,
    ip: header(req, 'cf-connecting-ip', 64),
    country: header(req, 'cf-ipcountry', 8) || claims.country || null,
    region: header(req, 'cf-region'),
    city: header(req, 'cf-ipcity'),
    postalCode: header(req, 'cf-postal-code', 32),
    latitude: header(req, 'cf-iplatitude', 32),
    longitude: header(req, 'cf-iplongitude', 32),
    timezone: header(req, 'cf-timezone', 64),
    userAgent: header(req, 'user-agent', 400),
    ray: header(req, 'cf-ray', 64),
  };
}

module.exports = { visitorFrom };
