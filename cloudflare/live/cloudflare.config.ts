import { defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

// live.yusteven.com：DNS 是指向 Cloudflare Tunnel 的 CNAME，所以这里用路由而不是自定义域名，
// Worker 里的 fetch(request) 才会回源到隧道
export default defineConfig({
  accountId: "9c9950fbda8391a0ef1f6cf58ef09330",
  worker: {
    name: "yusteven-live",
    entrypoint,
    compatibilityDate: "2026-12-17",
    workersDev: false,
    previewUrls: false,
    triggers: [triggers.fetch({ pattern: "live.yusteven.com/*", zone: "yusteven.com" })],
  },
});
