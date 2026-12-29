import OFFLINE from "./offline.html?raw";

// live.yusteven.com 的 DNS 指向家里电脑上的 Cloudflare Tunnel，这个 Worker 挂在前面：
// 首页先给离线页，页面探测到 Owncast 在线后带着一次性 cookie 刷新，才进入直播间。
const CLEAR = "owncast_ready=; Path=/; Max-Age=0; Secure; SameSite=Lax";

const offline = (status, extra) =>
  new Response(OFFLINE, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...extra } });
const offline503 = () => offline(503, { "Retry-After": "30", "Set-Cookie": CLEAR });

// 502/503/504：隧道通但 Owncast 没开；52x/530：隧道本身没连上（电脑关机或断网）
const isDown = (status) => (status >= 502 && status <= 504) || (status >= 520 && status <= 530);

const hasReadyCookie = (request) =>
  (request.headers.get("cookie") || "").split(";").some((c) => c.trim() === "owncast_ready=1");

/** 回源；连不上、超时或后端故障时返回 null */
async function origin(request, timeoutMs) {
  // 只给"等响应头"计时，响应头到了就取消，不会打断长连接和大文件
  const controller = new AbortController();
  const timer = timeoutMs && setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(request, { signal: controller.signal, redirect: "manual" });
    if (!isDown(response.status)) return response;
    await response.body?.cancel();
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function withHeaders(response, headers) {
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries(headers)) k === "Set-Cookie" ? out.headers.append(k, v) : out.headers.set(k, v);
  return out;
}

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);

    if (pathname === "/offline") return offline(200, { "X-Robots-Tag": "noindex" });

    if (pathname === "/") {
      if (!hasReadyCookie(request)) return offline(200, { "X-Robots-Tag": "noindex" });
      const home = await origin(request, 10_000);
      return home ? withHeaders(home, { "Cache-Control": "no-store", "Set-Cookie": CLEAR }) : offline503();
    }

    if (pathname === "/api/status") {
      const status = await origin(request, 2_500); // 离线页自己的探测超时是 3 秒
      return status
        ? withHeaders(status, { "Cache-Control": "no-store" })
        : Response.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
    }

    // 聊天 WebSocket（101）要原样返回
    return (await origin(request)) ?? offline503();
  },
};
