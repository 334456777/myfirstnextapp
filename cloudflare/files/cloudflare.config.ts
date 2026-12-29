import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

// files.yusteven.com：R2 里的文件 + 目录页，Basic Auth 沿用原来的账号密码
export default defineConfig(({ mode }) => {
  const staging = mode === "staging"; // 上线前在 workers.dev 上用测试账号验证，不碰正式域名
  return {
    accountId: "9c9950fbda8391a0ef1f6cf58ef09330",
    worker: {
      name: staging ? "yusteven-files-staging" : "yusteven-files",
      entrypoint,
      compatibilityDate: "2026-12-17",
      compatibilityFlags: ["nodejs_compat"],
      domains: staging ? [] : ["files.yusteven.com"],
      workersDev: staging,
      previewUrls: false,
      env: {
        FILES: bindings.r2({ name: "yusteven-files" }),
        // htpasswd 格式的一行：用户名:bcrypt 哈希
        HTPASSWD: bindings.secret(),
      },
      exports: { AuthGate: exports.durableObject({ storage: "sqlite" }) },
    },
  };
});
