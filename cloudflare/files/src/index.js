import { AuthGate, authorize } from "./auth.js";
import { listDirectory, renderDirectory } from "./listing.js";
import NOT_FOUND from "../../../share/Nginx-Fancyindex/404.html?raw";

export { AuthGate };

const PRIVATE = { "Cache-Control": "private, no-cache", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff" };
const html = (body, status, head) =>
  new Response(head ? null : body, { status, headers: { ...PRIVATE, "Content-Type": "text/html; charset=utf-8" } });

/** 解析单段 Range。返回 undefined（没有或看不懂，按整个文件返回）、"invalid"（416）或 {offset, length} */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || "").trim());
  if (!m || (m[1] === "" && m[2] === "")) return undefined;
  let start;
  let end;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
    if (m[2] !== "" && Number(m[2]) < start) return undefined;
  }
  if (start >= size) return "invalid";
  return { offset: start, length: end - start + 1 };
}

async function serveFile(request, env, key) {
  const isHead = request.method === "HEAD";
  const meta = await env.FILES.head(key);
  if (!meta) return null;

  const headers = new Headers(PRIVATE);
  meta.writeHttpMetadata(headers);
  headers.set("Cache-Control", PRIVATE["Cache-Control"]);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/octet-stream");
  headers.set("ETag", meta.httpEtag);
  headers.set("Last-Modified", meta.uploaded.toUTCString());
  headers.set("Accept-Ranges", "bytes");

  const inm = request.headers.get("if-none-match");
  if (inm && inm.split(",").some((t) => t.trim().replace(/^W\//, "") === meta.httpEtag)) {
    return new Response(null, { status: 304, headers });
  }

  const ifRange = request.headers.get("if-range");
  const range =
    !ifRange || ifRange === meta.httpEtag ? parseRange(request.headers.get("range"), meta.size) : undefined;
  if (range === "invalid") {
    headers.set("Content-Range", `bytes */${meta.size}`);
    return new Response(null, { status: 416, headers });
  }
  const length = range ? range.length : meta.size;
  headers.set("Content-Length", String(length));
  if (range) headers.set("Content-Range", `bytes ${range.offset}-${range.offset + length - 1}/${meta.size}`);
  if (isHead) return new Response(null, { status: range ? 206 : 200, headers });

  const object = await env.FILES.get(key, range ? { range } : undefined);
  if (!object) return null;
  const { readable, writable } = new FixedLengthStream(length);
  object.body.pipeTo(writable).catch(() => {}); // 客户端中途断开是正常情况
  return new Response(readable, { status: range ? 206 : 200, headers });
}

export default {
  async fetch(request, env, ctx) {
    const auth = await authorize(request, env, ctx.exports.AuthGate.getByName("gate"));
    if (auth === "limited") {
      return new Response("Too Many Requests\n", { status: 429, headers: { ...PRIVATE, "Retry-After": "60" } });
    }
    if (auth !== "ok") {
      return new Response("401 Authorization Required\n", {
        status: 401,
        headers: { ...PRIVATE, "WWW-Authenticate": 'Basic realm="account and password", charset="UTF-8"' },
      });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed\n", { status: 405, headers: { ...PRIVATE, Allow: "GET, HEAD" } });
    }

    const isHead = request.method === "HEAD";
    const url = new URL(request.url);
    let key;
    try {
      key = decodeURIComponent(url.pathname.slice(1));
    } catch {
      return html(NOT_FOUND, 404, isHead);
    }

    if (key === "" || key.endsWith("/")) {
      const entries = await listDirectory(env.FILES, key);
      return entries ? html(renderDirectory(key, entries), 200, isHead) : html(NOT_FOUND, 404, isHead);
    }
    const file = await serveFile(request, env, key);
    if (file) return file;
    // 目录少了末尾的斜杠：补上
    const probe = await env.FILES.list({ prefix: `${key}/`, limit: 1 });
    if (probe.objects.length > 0) return Response.redirect(`${url.origin}${url.pathname}/${url.search}`, 301);
    return html(NOT_FOUND, 404, isHead);
  },
};
