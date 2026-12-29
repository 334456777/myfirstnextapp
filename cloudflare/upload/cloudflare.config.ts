import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

// 只在本机 dev 模式用，从不部署：把大文件分片写进 R2
export default defineConfig({
  accountId: "9c9950fbda8391a0ef1f6cf58ef09330",
  worker: {
    name: "yusteven-upload-local",
    entrypoint,
    compatibilityDate: "2026-12-17",
    workersDev: false,
    previewUrls: false,
    env: { FILES: bindings.r2({ name: "yusteven-files", dev: { remote: true } }) },
  },
});
