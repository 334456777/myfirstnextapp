# pay-service

独立的月度预算账单服务。

**线上（pay.yusteven.com）跑的是 `cloudflare/pay/` 里的 Cloudflare Worker，数据在 D1 `yusteven-pay`**；本目录的 Express 版只用于本地开发和 E2E。两边的分工：

- **共用**：页面 `public/index.html`、`lib/access.js`、`lib/inject.js`（Worker 直接引用这里的文件）
- **各一份**：接口路由（`server.js` / `cloudflare/pay/src/index.js`）、`lib/statement.js`（文件 / D1）、`lib/period.js`（本地时区 / 固定东京时间）。改接口或数据格式时两边都要改

Access 和部署的总说明见仓库根 `CLAUDE.md`。

## 单文件设计（重要）

整页是**单一自包含的 `public/index.html`**（内联 CSS + JS + `<template>` 行模板），`server.js` 在请求时把初始状态注入进去。**刻意不拆成多文件**——这是私有的 `no-store` 单用户页面，拆分只会带来额外请求往返和首屏闪烁、且无缓存收益。改样式或逻辑都在这一个文件里，不要引入独立的 `.css`/`.js`。

前端用「单一 `state` 对象 + 分层渲染」：结构变化（增删行、排序）才重建 `<tbody>`，值变化只刷新派生数字。`amount` 全程是 `number`。

## Cloudflare Access（服务端校验，不能去掉）

- 每个请求先验 `Cf-Access-Jwt-Assertion`（`lib/access.js`，与 `pc-service/lib/access.js` 是同一份代码，改一处要同步另一处），验不过返回 401/503，路由和 JSON body 解析都不会执行。Worker 版行为相同
- 配置是 `ACCESS_TEAM_DOMAIN` / `ACCESS_AUD`（线上在 `cloudflare/pay/cloudflare.config.ts`，Express 版在 `ecosystem.config.js`）；缺了就对所有请求返回 503（失败即拒绝）
- `createApp({ verifier })`：默认用环境变量构造的校验器；只有测试和 `dev.js` 注入放行的假校验器。`dev.js` 不校验 Access，只用于本地开发和 E2E
- Express 版只监听 `127.0.0.1:3003`

## 后端结构（Express 版）

- `server.js`：`createApp()` 工厂 + 仅在 `require.main === module` 时 `listen`（便于测试 import app）
- `dev.js`：本地开发 / E2E 入口，同一个 app，跳过 Access 校验，只监听 127.0.0.1
- `lib/statement.js`：归一化 / `isWritable` 校验 / 原子读写（temp 文件 + rename）
- `lib/period.js`：月份元数据（en-US 标签）
- `lib/inject.js`：`jsonForScript` 把状态安全注入 `<script>`（转义 `<>&` 与 U+2028/2029，防注入）
- 数据是单个 JSON 文件，路径由 `MONTHLY_STATEMENT_DATA_PATH` 指定（见 `ecosystem.config.js`），开发默认 `data/monthly-statement.json`

## 命令

```bash
npm run dev    # node --watch dev.js → http://127.0.0.1:3213（跳过 Access）
npm test       # node:test：单元 + 集成
npm run e2e    # Playwright：端到端（首次需 npx playwright install chromium）
```

- 单元/集成测试零额外运行时依赖（用内置 `node:test`），`express` 是唯一生产依赖
- 两套测试互不干扰：`node --test` 只发现 `*.test.js`，Playwright 只扫 `e2e/*.spec.js`
- E2E 用独立端口 **3210** + `os.tmpdir()` 下的临时数据文件，**绝不碰真实数据**；Playwright 启动的是 `dev.js`（跳过 Access）

## 部署

```bash
cd ../cloudflare
npm test                        # 含 Worker 版的接口测试（cloudflare/pay/test/）
cd pay && npm run deploy
```

- 页面打包在 Worker 里，改了 `public/index.html` 也要部署才上线
- 数据是 D1 表 `statement` 里的一行 JSON；建表语句在 `cloudflare/pay/migrations/`。账单数据不要写进仓库（本仓库是公开的）
