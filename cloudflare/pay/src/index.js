import accessLib from "../../../pay-service/lib/access.js";
import injectLib from "../../../pay-service/lib/inject.js";
import { getPeriod } from "./lib/period.js";
import * as statement from "./lib/statement.js";
import PAGE from "../../../pay-service/public/index.html?raw";

const { createAccessVerifier, AccessError } = accessLib;
const { jsonForScript } = injectLib;

const AUTH_STATUS = { config: 503, keys: 503, missing: 401, invalid: 401, forbidden: 403 };
const MAX_BODY = 1024 * 1024;

// 私人单用户页面：不缓存、不收录
const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Frame-Options": "SAMEORIGIN",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

const json = (body, status = 200) => Response.json(body, { status, headers: HEADERS });
const text = (body, status = 200) =>
  new Response(body, { status, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

// 校验器留在 isolate 里，公钥缓存 1 小时
let verifier;
let verifierKey;
function getVerifier(env) {
  const key = `${env.ACCESS_TEAM_DOMAIN}|${env.ACCESS_AUD}`;
  if (verifierKey !== key) {
    verifier = createAccessVerifier({ teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD });
    verifierKey = key;
  }
  return verifier;
}

async function putStatement(request, env) {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") || "")) {
    return json({ error: "Invalid request body" }, 400);
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: "Request body too large" }, 413);
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Invalid request body" }, 400);
  }
  if (!statement.isWritable(body)) return json({ error: "Invalid request body" }, 400);
  return json(await statement.write(env.DB, body));
}

export async function handle(request, env, access = getVerifier(env)) {
  const url = new URL(request.url);
  if (url.pathname === "/robots.txt") return text("User-agent: *\nDisallow: /\n");

  try {
    await access.verify(request.headers.get("cf-access-jwt-assertion") ?? undefined);
  } catch (err) {
    if (!(err instanceof AccessError)) throw err;
    const status = AUTH_STATUS[err.code] || 401;
    console.warn(`[auth] ${status} ${err.code}: ${err.message} ${request.method} ${url.pathname}`);
    if (url.pathname.startsWith("/api/")) {
      return json({ error: "auth", code: err.code, message: err.message }, status);
    }
    return text(
      `无法验证身份：${err.message}\n请通过 https://pay.yusteven.com 访问并完成 Cloudflare Access 登录。\n`,
      status,
    );
  }

  const isRead = request.method === "GET" || request.method === "HEAD";
  if (url.pathname === "/api/monthly-statement") {
    try {
      if (isRead) return json(await statement.read(env.DB));
      if (request.method === "PUT") return await putStatement(request, env);
    } catch (err) {
      console.error(`${request.method} /api/monthly-statement:`, err);
      return json({ error: request.method === "PUT" ? "Save failed" : "Internal server error" }, 500);
    }
  }
  if (!isRead) return text("Not Found", 404);

  const initialState = { ...(await statement.readOrEmpty(env.DB)), period: getPeriod() };
  const html = PAGE.replace("__INITIAL_STATE__", () => jsonForScript(initialState));
  return new Response(html, { headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" } });
}

export default { fetch: (request, env) => handle(request, env) };
