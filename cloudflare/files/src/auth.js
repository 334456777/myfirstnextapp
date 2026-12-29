import { DurableObject } from "cloudflare:workers";
import bcrypt from "bcryptjs";

const WINDOW_MS = 60_000;
const MAX_FAILS_PER_IP = 10; // 每个 IP 每分钟
const MAX_FAILS_TOTAL = 60; // 全站每分钟

const enc = new TextEncoder();

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 解析 Basic Auth 头，返回 "用户名:密码"；格式不对返回 null */
export function parseBasic(header) {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header || "");
  if (!m) return null;
  try {
    const bytes = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
    const pair = new TextDecoder().decode(bytes);
    return pair.includes(":") ? pair : null;
  } catch {
    return null;
  }
}

// bcrypt 一次要几十毫秒 CPU，超过免费套餐 Worker 的 10 ms，所以放在 Durable Object 里算。
// 验证通过后只在内存里记住摘要，之后的请求（视频拖动会发很多 Range 请求）不用再算。
export class AuthGate extends DurableObject {
  good = new Set();
  fails = [];

  async verify(pair, ip) {
    const digest = await sha256Hex(`${this.env.HTPASSWD}\n${pair}`);
    if (this.good.has(digest)) return "ok";

    const now = Date.now();
    this.fails = this.fails.filter((f) => now - f.at < WINDOW_MS);
    if (this.fails.length >= MAX_FAILS_TOTAL || this.fails.filter((f) => f.ip === ip).length >= MAX_FAILS_PER_IP) {
      return "limited";
    }

    const i = pair.indexOf(":");
    const user = pair.slice(0, i);
    const password = pair.slice(i + 1);
    const j = this.env.HTPASSWD.indexOf(":");
    const hash = this.env.HTPASSWD.slice(j + 1).trim();
    const passwordOk = bcrypt.compareSync(password, hash); // 用户名不对也照样算，不泄露用户名是否存在
    if (passwordOk && user === this.env.HTPASSWD.slice(0, j)) {
      this.good.add(digest);
      return "ok";
    }
    this.fails.push({ at: now, ip });
    return "denied";
  }
}

// 同一 isolate 里验证过的凭据，最多信任 5 分钟，省掉一次 Durable Object 往返
const seen = new Map();
const SEEN_MS = 5 * 60_000;

export async function authorize(request, env, gate) {
  const pair = parseBasic(request.headers.get("authorization"));
  if (!pair) return "denied";
  const key = await sha256Hex(`${env.HTPASSWD}\n${pair}`);
  if ((seen.get(key) || 0) > Date.now()) return "ok";
  const result = await gate.verify(pair, request.headers.get("cf-connecting-ip") || "unknown");
  if (result === "ok") {
    if (seen.size > 100) seen.clear();
    seen.set(key, Date.now() + SEEN_MS);
  }
  return result;
}
