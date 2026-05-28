# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 仓库结构

这是一个多服务仓库，包含**两个独立产品**：

1. **监控仪表板**（www.yusteven.com）：`nextjs-app/` 前端 + `backend/` 两个 Express 服务
2. **pay-service**（pay.yusteven.com）：独立的月度预算账单服务，详见 `pay-service/CLAUDE.md`（在该目录工作时自动加载；注意其页面是刻意的单文件 `index.html` 设计，勿拆分）

三者独立端口、独立部署，互不依赖。

- 提交信息用 Conventional Commits 风格、带 scope，例如 `fix(pay-service): ...`
- `AGENTS.md` 是本文件的软链接——只改 CLAUDE.md 即可，别新建 AGENTS.md
- GitHub 仓库：`334456777/myfirstnextapp`

---

## 监控仪表板（nextjs-app + backend）

实时监控系统日志、舒曼共振图像（SOSRFF）和 ECMWF 天气预报。技术栈：Next.js 16 App Router + React 19 + TypeScript。

**采用类 app 单页设计**——侧边栏卡片切换内容区，不要改为多页路由。

### 开发命令（在 `nextjs-app/`）

```bash
npm run dev    # 热更新
npm run build
npm start
npm run lint   # eslint
```

首次开发：`cp .env.example .env.local`（已含默认值，指向线上 API）。

### 架构关键点

- **单页交互**：`MainContent` → `Sidebar`（左侧卡片）+ `DisplayArea`（右侧内容）。hover 卡片预览、click 锁定选中。
- `lib/constants.ts` 定义 4 个卡片配置；`lib/data.ts` 的 `getVisibleCards()` 按日志文件是否有内容动态过滤。`DisplayArea` 按 `contentType` 动态加载 `LogViewer`/`VersionViewer`/`WeatherViewer`。
- **数据获取**：`app/page.tsx` 服务端预取天气和可见卡片，ISR 每 5 分钟重新验证；`lib/weather.ts`、`lib/data.ts` 用 `'server-only'` 保护；客户端用 `useEffect`+`fetch` 或 SWR。
- **API 代理**：`next.config.js` rewrites `/api/weather/*` → 3001、`/api/image/*` → 3002。
- **开发/生产差异**：日志路径开发用 `public/logs/*.log`（mock）、生产用 `/home/yusteven/boluo/pyt/*.log`，`lib/constants.ts` 按环境自动切换。开发环境（`NODE_ENV=development` 或 `NEXT_PUBLIC_DEV_MODE=true`）跳过文件存在检查，显示所有卡片。

### 后端服务（`backend/`，systemd 管理）

| 服务 | 端口 | 功能 |
|---|---|---|
| weather-server.js | 3001 | ECMWF API 代理，文件缓存到 `backend/cache/` |
| s3-server.js | 3002 | AWS S3 图片版本列表 + 流式传输，临时 token 认证 |

重启：`sudo systemctl restart weather-service` / `s3-service`。
后端 `backend/.env`：AWS S3 凭证（`AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY`、`AWS_REGION=ap-northeast-1`、`AWS_S3_BUCKET=sosrff`）。

### 部署

`/home/yusteven/html` 是 `/var/www/html` 的软链接，指向同一目录，只需 build 一次：

```bash
cd /var/www/html/nextjs-app && npm run build
pm2 restart nextjs-app
```

前端 `nextjs-app/.env.local`：`NEXT_PUBLIC_BACKEND_URL=https://www.yusteven.com`。

---

## Nginx + Cloudflare

- Nginx 处理 HTTP→HTTPS 跳转、裸域→www 跳转、API 代理路由（配置见项目根 `nginx.conf`，对应 `/etc/nginx/sites-enabled/default`）
- **主站 www.yusteven.com**：Cloudflare Flexible SSL（Cloudflare→服务器之间是 HTTP）
- **pay.yusteven.com**：Cloudflare **Full SSL + Zero Trust Access**（与主站不同，pay 走 Access 鉴权）
- Cloudflare Speed Brain 可能在空闲后预加载路由器固件页，如遇 `/cgi-bin/cgi?req=twz` 跳转，在 Cloudflare 仪表板禁用 Speed Brain
