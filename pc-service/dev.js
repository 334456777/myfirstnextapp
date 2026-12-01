'use strict';

// 本地开发预览：`npm run dev` → http://127.0.0.1:3214
// 用假 pcpower（test/fixtures/fake-pcpower，模拟开关机状态）+ 跳过 Access 校验 + 临时记录文件。
// 只监听 127.0.0.1，pcpower 路径写死为 stub，绝不会调用真实的 /usr/local/bin/pcpower。

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHandler } = require('./server');
const { createController } = require('./lib/pcpower');
const { History } = require('./lib/history');

const FAKE_PCPOWER = path.join(__dirname, 'test', 'fixtures', 'fake-pcpower');
const port = Number(process.env.DEV_PORT) || 3214;
const origin = `http://127.0.0.1:${port}`;

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-service-dev-'));
  const stateFile = path.join(dir, 'state');
  fs.writeFileSync(stateFile, process.env.DEV_PC_STATE || 'off');
  process.env.FAKE_PCPOWER_STATE = stateFile;
  process.env.FAKE_PCPOWER_SLEEP = '1';
  process.env.FAKE_PCPOWER_MODE ||= 'ok';

  const history = await new History(path.join(dir, 'history.json')).load();
  const controller = createController({ bin: FAKE_PCPOWER, history });
  const verifier = { verify: async () => ({ email: 'dev@localhost', country: 'JP' }) };
  const handler = createHandler({ verifier, controller, history, publicOrigin: origin });

  http.createServer((req, res) => {
    // 模拟 Cloudflare 注入的访问者头
    Object.assign(req.headers, {
      'cf-connecting-ip': '203.0.113.7', 'cf-ipcountry': 'JP', 'cf-ipcity': 'Tokyo', 'cf-region': 'Tokyo',
      'cf-iplatitude': '35.68950', 'cf-iplongitude': '139.69171', 'cf-timezone': 'Asia/Tokyo', 'cf-ray': 'dev-NRT',
    });
    handler(req, res);
  }).listen(port, '127.0.0.1', () => {
    console.log(`[dev] ${origin}  （假 pcpower，模拟状态文件 ${stateFile}；FAKE_PCPOWER_MODE=${process.env.FAKE_PCPOWER_MODE}）`);
  });
}

main();
