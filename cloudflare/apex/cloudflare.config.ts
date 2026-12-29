import { defineConfig } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

// yusteven.com：301 到 www
export default defineConfig({
  accountId: "9c9950fbda8391a0ef1f6cf58ef09330",
  worker: {
    name: "yusteven-apex",
    entrypoint,
    compatibilityDate: "2026-12-17",
    domains: ["yusteven.com"],
    workersDev: false,
    previewUrls: false,
  },
});
