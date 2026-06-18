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

**UI 是 Claude Design 交付稿的重写**（Calm neutral Swiss / Claude 风格）：暖灰 off-white、oklch 设计令牌、Source Serif 4 + Inter + JetBrains Mono 字体、单线条图标、克制的 terracotta 强调色。样式集中在单一 `app/globals.css`（语义类名 + `data-*` 属性驱动主题），**不再用 CSS Modules**——改样式请编辑 globals.css，勿新建 .module.css。

### 开发命令（在 `nextjs-app/`）

```bash
npm run dev    # 热更新
npm run build
npm start
npm run lint   # eslint
```

首次开发：`cp .env.example .env.local`（已含默认值，指向线上 API）。

### 架构关键点

- **单页交互**：客户端根组件 `MainContent` → `Sidebar`（左侧卡片）+ `main`（header + 内容区）。hover 卡片预览、click 锁定选中；未选中时显示 `IdleClock`（呼吸冒号大时钟）。`MainContent` 按卡片 `type` 直接渲染 `LogViewer`/`VersionViewer`/`WeatherViewer`/`IdleClock`（无独立 DisplayArea）。
- **组件**：`Sidebar` `IdleClock` `LogViewer` `VersionViewer` `WeatherViewer` `Lightbox`（图片放大）`Icons.tsx`（单线条 SVG 图标）。辅助库：`lib/logParse.ts`（客户端日志解析器，容错）、`lib/useNow.ts`（`useSyncExternalStore` 时钟 hook，避免水合告警）。
- **主题/布局状态**（`TweakState`，定义在 `MainContent`）：layout（left/top/rail）、theme、font、density、hue（强调色）、activeId（选中卡片），写入 `localStorage('dashboard-tweaks')`，并应用到 `<html>` 的 `data-layout/theme/font/density` 与 `--accent-h`。原右下 Tweaks 设置面板（FAB）已移除——这些值仅从 localStorage 读取应用，运行时只有 activeId（点选卡片）与 layout（侧栏 rail 折叠）会变。`app/layout.tsx` 内有无闪烁初始化脚本（首屏前读 localStorage 应用主题）+ Google Fonts link。
- `lib/constants.ts` 定义 4 个卡片配置（含 `displayTitle`/`sub`）+ `sidebarLinks`（侧栏底部「外部链接」区，跳转到主机上其他独立站点 cards/tlr/pay，`target=_blank` 新标签打开 + 跳转图标）；`lib/data.ts` 的 `getVisibleCards()` 按日志文件是否有内容动态过滤。
- **数据获取**：`app/page.tsx` 服务端预取天气和可见卡片，ISR 每 5 分钟重新验证；`lib/weather.ts`、`lib/data.ts` 用 `'server-only'` 保护；`LogViewer` 用 `fetch` 拉日志文本、`WeatherViewer` 用 SWR、`VersionViewer` 直接 `fetch` S3 图片 API（均接真实后端，普通 `<img>` 渲染 + crossfade/lightbox）。
- **API 代理**：`next.config.js` rewrites `/api/weather/*` → 3001、`/api/image/*` → 3002。
- **开发/生产差异**：日志路径开发用 `public/logs/*.log`（mock，已 gitignore，含 `urls.log`/`critical_errors.log` 示例）、生产用 `/home/yusteven/boluo/pyt/*.log`，`lib/constants.ts` 按环境自动切换。开发环境（`NODE_ENV=development` 或 `NEXT_PUBLIC_DEV_MODE=true`）跳过文件存在检查，显示所有卡片。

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
