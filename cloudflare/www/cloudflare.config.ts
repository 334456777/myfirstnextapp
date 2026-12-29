import { defineConfig } from "cf/config";

// www.yusteven.com：单文件静态主页，只有静态资源，没有 Worker 代码
export default defineConfig({
  accountId: "9c9950fbda8391a0ef1f6cf58ef09330",
  worker: {
    name: "yusteven-www",
    compatibilityDate: "2026-12-17",
    domains: ["www.yusteven.com"],
    workersDev: false,
    previewUrls: false,
  },
});
