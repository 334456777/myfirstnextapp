import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

// pay.yusteven.com：月度账单。前面有 Cloudflare Access，Worker 里再校验一次 Access JWT
export default defineConfig({
  accountId: "9c9950fbda8391a0ef1f6cf58ef09330",
  worker: {
    name: "yusteven-pay",
    entrypoint,
    compatibilityDate: "2026-12-17",
    compatibilityFlags: ["nodejs_compat"],
    domains: ["pay.yusteven.com"],
    // 只能从 pay.yusteven.com 进来，不留绕过 Access 的 workers.dev 入口
    workersDev: false,
    previewUrls: false,
    env: {
      DB: bindings.d1({ name: "yusteven-pay" }),
      // AUD 不是机密：未登录访问时登录跳转 URL 里就有
      ACCESS_TEAM_DOMAIN: bindings.text("fftty.cloudflareaccess.com"),
      ACCESS_AUD: bindings.text("d2db3e1f6bcf30b3d0f68fab2f83cceac3e7da44912842981f7dc47e25c64f4c"),
    },
  },
});
