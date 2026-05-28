# pay-service

独立的月度预算账单服务（Express，端口 3003）。边缘配置（Nginx / Cloudflare Full SSL + Zero Trust Access）见仓库根 `CLAUDE.md`。

## 单文件设计（重要）

整页是**单一自包含的 `public/index.html`**（内联 CSS + JS + `<template>` 行模板），`server.js` 在请求时把初始状态注入进去。**刻意不拆成多文件**——这是私有的 `no-store` 单用户页面，拆分只会带来额外请求往返和首屏闪烁、且无缓存收益。改样式或逻辑都在这一个文件里，不要引入独立的 `.css`/`.js`。

前端用「单一 `state` 对象 + 分层渲染」：结构变化（增删行、排序）才重建 `<tbody>`，值变化只刷新派生数字。`amount` 全程是 `number`。

## 后端结构

- `server.js`：`createApp()` 工厂 + 仅在 `require.main === module` 时 `listen`（便于测试 import app）
- `lib/statement.js`：归一化 / `isWritable` 校验 / 原子读写（temp 文件 + rename）
- `lib/period.js`：月份元数据（en-US 标签）
- `lib/inject.js`：`jsonForScript` 把状态安全注入 `<script>`（转义 `<>&` 与 U+2028/2029，防注入）
- 数据是单个 JSON 文件，路径由 `MONTHLY_STATEMENT_DATA_PATH` 指定（见 `ecosystem.config.js`），开发默认 `data/monthly-statement.json`

## 命令

```bash
npm run dev    # node --watch
npm test       # node:test：单元 + 集成
npm run e2e    # Playwright：端到端（首次需 npx playwright install chromium）
```

- 单元/集成测试零额外运行时依赖（用内置 `node:test`），`express` 是唯一生产依赖
- 两套测试互不干扰：`node --test` 只发现 `*.test.js`，Playwright 只扫 `e2e/*.spec.js`
- E2E 用独立端口 **3210** + `os.tmpdir()` 下的临时数据文件，**绝不碰真实数据**

## 部署

PM2 管理（`ecosystem.config.js`，cwd `/home/yusteven/html/pay-service`），端口 3003：

```bash
pm2 restart pay-service
```
