// 把任意大小的文件分片传进 files.yusteven.com 的 R2 存储桶（cf / 控制台单个文件上限约 300 MB）
// 用法（在 cloudflare/ 下）：npm run upload -- <本地文件> [站内路径，默认是文件名]
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const PART = 32 * 1024 * 1024;
const TYPES = { ".mp4": "video/mp4", ".zip": "application/zip", ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".jpg": "image/jpeg", ".png": "image/png", ".mp3": "audio/mpeg" };

const [arg, key = path.basename(arg ?? "")] = process.argv.slice(2);
const file = arg && path.resolve(process.env.INIT_CWD || ".", arg); // npm run 会切换目录，相对路径按敲命令的位置算
if (!file || !fs.statSync(file).isFile()) throw new Error("用法：npm run upload -- <本地文件> [站内路径]");
if (key.startsWith("/") || key.endsWith("/")) throw new Error("站内路径不要以 / 开头或结尾");

const { size, mtime } = fs.statSync(file);
if (size === 0) throw new Error("空文件不用这个工具传");
const type = TYPES[path.extname(key).toLowerCase()] || "application/octet-stream";

// 只在本机监听的临时服务，通过远程绑定写 R2，传完就关
const root = path.dirname(fileURLToPath(import.meta.url));
process.chdir(root);
const server = await createServer({ root, server: { host: "127.0.0.1", port: 8799 }, logLevel: "error" });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, "");

const url = (p, extra) => `${base}${p}?${new URLSearchParams({ key, ...extra })}`;
const ok = async (r) => {
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.json();
};

try {
  const { uploadId } = await ok(await fetch(url("/create", { type, mtime: mtime.toISOString() }), { method: "POST" }));
  const fd = fs.openSync(file);
  const count = Math.ceil(size / PART);
  const parts = [];
  const md5 = [];
  let next = 0;
  const work = async () => {
    while (next < count) {
      const i = next++;
      const buf = Buffer.alloc(Math.min(PART, size - i * PART));
      fs.readSync(fd, buf, 0, buf.length, i * PART);
      md5[i] = createHash("md5").update(buf).digest();
      for (let attempt = 1; ; attempt++) {
        try {
          parts[i] = await ok(await fetch(url("/part", { id: uploadId, n: i + 1 }), { method: "PUT", body: buf }));
          break;
        } catch (err) {
          if (attempt === 3) throw err;
        }
      }
    }
  };
  await Promise.all([work(), work(), work()]);
  const done = await ok(await fetch(url("/complete", { id: uploadId }), { method: "POST", body: JSON.stringify(parts) }));
  const etag = `${createHash("md5").update(Buffer.concat(md5)).digest("hex")}-${count}`;
  if (done.size !== size || done.etag !== etag) throw new Error("上传后的大小或校验值与本地不一致");
  console.log(`已上传并校验：${key}（${size} 字节）`);
} finally {
  await server.close();
}
process.exit();
