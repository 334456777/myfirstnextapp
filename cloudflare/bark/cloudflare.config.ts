import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

// bark.yusteven.com：bark-server（Finb/bark-server）的 Workers 版，接口与 v2.3.5 兼容
export default defineConfig(({ mode }) => {
  const staging = mode === "staging"; // 上线前在 workers.dev 上验证用；注意它和线上共用同一个 D1
  return {
    accountId: "9c9950fbda8391a0ef1f6cf58ef09330",
    worker: {
      name: staging ? "yusteven-bark-staging" : "yusteven-bark",
      entrypoint,
      compatibilityDate: "2026-12-17",
      domains: staging ? [] : ["bark.yusteven.com"],
      workersDev: staging,
      previewUrls: false,
      env: {
        DB: bindings.d1({ name: "yusteven-bark" }),
        APNS_PRIVATE_KEY: bindings.secret(),
      },
    },
  };
});
