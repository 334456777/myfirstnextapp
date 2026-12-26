# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 仓库结构

这是一个多服务仓库：

1. **主页**（www.yusteven.com）：`www/index.html` 单文件静态页，nginx 直接提供，无后端
2. **pay-service**（pay.yusteven.com）：独立的月度预算账单服务，详见 `pay-service/CLAUDE.md`（在该目录工作时自动加载；注意其页面是刻意的单文件 `index.html` 设计，勿拆分）
3. **pc-service**（pc.yusteven.com）：远程按电脑电源键（调用 `/usr/local/bin/pcpower` → Uno 继电器），零依赖 Node 服务，端口 3004，详见 `pc-service/CLAUDE.md`。**绝不要运行真实的 `pcpower`**（任何子命令都不行），测试和开发一律用 `pc-service/test/fixtures/fake-pcpower`
4. **监控仪表板（已下线）**：`nextjs-app/` 前端 + `backend/` 两个 Express 服务，2026-11-27 起停止运行，代码保留备查

各服务独立端口、独立部署，互不依赖。

- 提交信息用 Conventional Commits 风格、带 scope，例如 `fix(pay-service): ...`
- `AGENTS.md` 是本文件的软链接——只改 CLAUDE.md 即可，别新建 AGENTS.md
- GitHub 仓库：`334456777/myfirstnextapp`

---

## 站点 ↔ 文件对照

nginx 配置是 `/etc/nginx/sites-available/<域名>`（软链到 sites-enabled，不入库）。要改某个网页，按下表找文件：

| 域名 | nginx 怎么提供 | 要改的文件 | 改完怎么生效 |
|---|---|---|---|
| www.yusteven.com（裸域 301 到这） | 静态，`root /var/www/html/www` | `www/index.html`（标题变幻那段由 `tools/title-morph/` 生成） | 立即（浏览器缓存最多 10 分钟） |
| pay.yusteven.com | 反代 `127.0.0.1:3003`（pm2 `pay-service`） | 页面 `pay-service/public/index.html`；后端 `pay-service/server.js`、`lib/` | 页面每次请求都重新读，立即生效；后端要 `pm2 restart pay-service` |
| pc.yusteven.com | 反代 `127.0.0.1:3004`（pm2 `pc-service`） | 页面 `pc-service/public/index.html`；后端 `pc-service/server.js`、`lib/` | 页面只在启动时读一次，改什么都要 `pm2 restart pc-service` |
| files.yusteven.com | `alias /var/www/html/share/` + fancyindex 目录列表，Basic Auth（`/etc/nginx/.htpasswd`） | 目录页模板 `share/Nginx-Fancyindex/{header,footer,404}.html`；分享的文件直接放 `share/`（不入库） | 立即 |

以下站点的文件**不在本仓库**：

| 域名 | 提供方式 / 文件位置 |
|---|---|
| cards.yusteven.com（落差扑克牌占卜） | 静态 `/home/yusteven/cards-web/dist`（Astro 构建产物）；源码检出在 `/home/yusteven/cards-web-src`（GitHub `334456777/cards-web`，改之前先 `git pull`），构建与部署见该仓库的 CLAUDE.md |
| games.yusteven.com（疆域争霸，OpenFront 非官方修改版） | `/openfrontio/` 反代 pm2 `openfrontio`（主服务器 `:3000`，工作进程 `:3001`/`:3002`），其他路径 302 到 `/openfrontio/`；部署目录 `/home/yusteven/games/openfrontio`（`app` → `releases/<提交号>`），源码 GitHub `334456777/OpenFrontIO` 的 `self-hosted` 分支，在 Windows 上构建、用 `deploy/self-hosted/deploy.sh` 部署，详见部署目录的 `README.md` |
| live.yusteven.com（Owncast 直播） | 反代 Windows `10.0.1.3:8081`；首页抢先显示和离线页是静态 `/var/www/live-offline/index.html` |
| bark.yusteven.com | 反代 bark-server `:7777` |
| bot.yusteven.com | 反代 `127.0.0.1:7878`（docker `telegrambot-chatgpt-telegram-workers`） |
| 其他 Host | `00-default` 直接 444 断开（`sites-available/default` 是旧配置，未启用） |

---

## 暂存的补丁（`/home/yusteven/patches/`，不入库）

cards.yusteven.com 的「卦例」功能（2026-12-15 做完，决定暂不上线）：站长上传抽牌记录（三张牌的照片、按抽到顺序选站内的三张牌、起卦时间、问题、隐藏牌、解到的百分比、解牌），所有人可读，牌可点开跳到单卡页。存成两个 `git format-patch` 补丁，要用时 `git am` 打上。**平时不要主动提起这两个补丁**；只有站长提的需求可能用得上时，才去查看补丁内容再决定要不要用。

| 文件 | 打到哪个仓库 | 内容 |
|---|---|---|
| `cards-service.patch` | 本仓库（基于 `ce79ee3`） | 后端 `cards-service/`：零依赖 Node，端口 3005，`/api/` 公开只读、`/admin/api/` 站长写接口（源站校验 Access JWT），照片服务端去掉 Exif/GPS；附 nginx 配置片段；外加本文件里关于它的几行 |
| `cards-web-cases.patch` | GitHub `334456777/cards-web`（基于 `522f621`） | 页面：`/cases` 公开列表、`/admin/cases` 记卦 / 改卦 / 删卦表单，导航 / 页脚 / 首页入口，重裁的子集字体 |

打上后还要：`cd cards-service && pm2 start ecosystem.config.js && pm2 save`；按 `cards-service/CLAUDE.md` 末尾的片段改 cards.yusteven.com 的 nginx；重新建一个 Cloudflare Access 应用保护 `cards.yusteven.com/admin/*`（Path 填 `admin/*`，策略同 pay/pc），把它的 AUD 换进 `cards-service/ecosystem.config.js`（补丁里那个 AUD 对应的应用已删）；cards-web 照常走 CI 构建 + 部署。

---

## 主页（`www/`）

- **刻意的单文件设计**：HTML + 内联 CSS + 内联 SVG 图标（含 favicon data URI）+ 一段内联 JS（仅用于标题变幻），无外部资源，勿拆分或引入构建工具（`tools/title-morph/` 只是离线生成器，不参与部署）
- 内容是外部链接列表（沿用原仪表板侧边栏 `sidebarLinks`）：落差扑克牌占卜 / 核反应堆模拟器 / 游戏 / 直播 / 文件分享 / 月度账单 / GitHub / PowerPC，`target=_blank` 新标签打开
- 风格延续原仪表板：暖灰 off-white、terracotta 强调色、1.5px 单线条图标，`prefers-color-scheme` 自动深色
- **标题字体变幻**：每次打开页面随机一款字体，之后每 2.5s 换一款（Fisher–Yates 洗牌：一轮内每款恰好出现一次，播完重洗，接缝处不连续重复），字形轮廓逐帧插值成下一款（无模糊）。启用 JS 后标题**始终由 SVG 绘制**——静止和变形用同一套多边形（每条轮廓 256 点，自写折线采样），衔接逐点连续；勿改回「静止显示文字、变形时切 SVG」，两种渲染有亚像素差异，起止会跳。`<h1>` 里的真实文字透明，只供读屏 / 选中，无 JS 时固定显示首款字体；`prefers-reduced-motion` 下直接切换、不变形
  - **为加载速度做的取舍，勿退回**：只内嵌首款字体（子集 woff2，约 2 KB）；其余字体在页面里只有轮廓数据，字符位置由 `generate.py` 用 HarfBuzz 离线算好（与浏览器实测差 ≤ 0.02px），所以页面不加载其他字体、不等字体就绪、不测量排版。轮廓用紧凑整数编码（`CompactPen` 编码，`morph.js` 的 `flatten` 解码），用到哪款才解码哪款；下一次变形在停留期间预先算好。52 款时整页约 117 KB，压缩传输约 49 KB
  - 标题框高度、基线、字距是 `generate.py` 里的常量（`BOX_PX`、`BASELINE_PX`、`SPACING_PX`），改页面 h1 的字号 / 字距时要同步改
  - **这部分由 `tools/title-morph/generate.py` 生成**，页面里用 `title-morph:{css,html,js}:begin/end` 标记包住，**勿手改**。换字体 / 调字号 / 改标题文字 / 改节奏：编辑 `generate.py` 顶部配置（变形逻辑在 `morph.js`），然后在仓库根目录运行 `uv run tools/title-morph/generate.py`（依赖按脚本内 PEP 723 元数据自动安装；需联网访问 Google Fonts；`--dry-run` 只打印统计不写文件）。pai 上 uv 在 `~/.local/bin/uv`
  - 字体须为 Google Fonts 上的家族，且子集为静态实例（脚本会检查）；加新字体后对比一下视觉大小，必要时调配置里的 size 校正
  - **选字体关注粗细**：站长不喜欢偏粗的标题。平均笔画粗细要在约 1.6–2.8px（2 × 轮廓面积 ÷ 周长，生成脚本会逐款打印「粗细」；现有 52 款为 1.61–2.76px）。能调字重的一般用 300–500；只有偏粗单一字重的不要用（Pacifico、Alfa Slab One、Abril Fatface、Righteous 已因此换掉）
  - 另外不选：只有大写字形的、轮廓太碎的（单款约 12 KB 以上）、在 32px 下和已有字体分不清的
- `www/` 目录归 `yusteven` 所有（`/var/www/html` 本身归 www-data），直接编辑即可，nginx 无需 reload
- **缓存**：响应头 `Cache-Control: public, max-age=600`，只有浏览器缓存 10 分钟（Cloudflare 不缓存 HTML）；改页面后已访问过的人最多 10 分钟后看到新版，自己可强制刷新

---

## 监控仪表板（已下线：nextjs-app + backend）

2026-11-27 下线，当前状态：

- pm2 已删除 `nextjs-app` 并 `pm2 save`（dump 中只剩 `pay-service`）
- `weather-service` / `s3-service` 已 `systemctl disable --now`
- `nextjs-app/.next/` 构建产物和 `backend/cache/` 已清理
- nginx 不再代理 3000/3001/3002，`/api/*`、`/logs/*` 等旧路径均 404

恢复（如需）：

```bash
cd /var/www/html/nextjs-app && npm run build
pm2 start ecosystem.config.js --only nextjs-app && pm2 save
sudo systemctl enable --now weather-service s3-service
# 另需把 /etc/nginx/sites-available/yusteven.com 的 www 443 块改回反代：
#   / 和静态资源 → localhost:3000，/api/weather → 3001，/api/image → 3002，
#   /logs/(urls|critical_errors).log → alias /home/yusteven/boluo/pyt/（参考 git 历史中的 nginx.example.conf）
```

以下为下线前的架构说明，保留备查。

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

首次开发：`cp .env.example .env.local`（已含默认值，指向线上 API——注意线上 API 已下线）。

### 架构关键点

- **单页交互**：客户端根组件 `MainContent` → `Sidebar`（左侧卡片）+ `main`（header + 内容区）。hover 卡片预览、click 锁定选中；未选中时显示 `IdleClock`（呼吸冒号大时钟）。`MainContent` 按卡片 `type` 直接渲染 `LogViewer`/`VersionViewer`/`WeatherViewer`/`IdleClock`（无独立 DisplayArea）。
- **组件**：`Sidebar` `IdleClock` `LogViewer` `VersionViewer` `WeatherViewer` `Lightbox`（图片放大）`Icons.tsx`（单线条 SVG 图标）。辅助库：`lib/logParse.ts`（客户端日志解析器，容错）、`lib/useNow.ts`（`useSyncExternalStore` 时钟 hook，避免水合告警）。
- **主题/布局状态**（`TweakState`，定义在 `MainContent`）：layout（left/top/rail）、theme、font、density、hue（强调色）、activeId（选中卡片），写入 `localStorage('dashboard-tweaks')`，并应用到 `<html>` 的 `data-layout/theme/font/density` 与 `--accent-h`。原右下 Tweaks 设置面板（FAB）已移除——这些值仅从 localStorage 读取应用，运行时只有 activeId（点选卡片）与 layout（侧栏 rail 折叠）会变。`app/layout.tsx` 内有无闪烁初始化脚本（首屏前读 localStorage 应用主题）+ Google Fonts link。
- `lib/constants.ts` 定义 4 个卡片配置（含 `displayTitle`/`sub`）+ `sidebarLinks`（侧栏底部「外部链接」区，跳转到主机上其他独立站点，`target=_blank` 新标签打开 + 跳转图标）；`lib/data.ts` 的 `getVisibleCards()` 按日志文件是否有内容动态过滤。
- **数据获取**：`app/page.tsx` 服务端预取天气和可见卡片，ISR 每 5 分钟重新验证；`lib/weather.ts`、`lib/data.ts` 用 `'server-only'` 保护；`LogViewer` 用 `fetch` 拉日志文本、`WeatherViewer` 用 SWR、`VersionViewer` 直接 `fetch` S3 图片 API（均接真实后端，普通 `<img>` 渲染 + crossfade/lightbox）。
- **API 代理**：`next.config.js` rewrites `/api/weather/*` → 3001、`/api/image/*` → 3002。
- **开发/生产差异**：日志路径开发用 `public/logs/*.log`（mock，已 gitignore，含 `urls.log`/`critical_errors.log` 示例）、生产用 `/home/yusteven/boluo/pyt/*.log`，`lib/constants.ts` 按环境自动切换。开发环境（`NODE_ENV=development` 或 `NEXT_PUBLIC_DEV_MODE=true`）跳过文件存在检查，显示所有卡片。

### 后端服务（`backend/`，systemd 管理，已 disable）

| 服务 | 端口 | 功能 |
|---|---|---|
| weather-server.js | 3001 | ECMWF API 代理，文件缓存到 `backend/cache/` |
| s3-server.js | 3002 | AWS S3 图片版本列表 + 流式传输，临时 token 认证 |

后端 `backend/.env`：AWS S3 凭证（`AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY`、`AWS_REGION=ap-northeast-1`、`AWS_S3_BUCKET=sosrff`）。

前端 `nextjs-app/.env.local`：`NEXT_PUBLIC_BACKEND_URL=https://www.yusteven.com`。`/home/yusteven/html` 是 `/var/www/html` 的软链接。

---

## Nginx + Cloudflare

- 配置不在仓库中：`/etc/nginx/sites-available/yusteven.com`（软链到 sites-enabled）。处理 HTTP→HTTPS 跳转、裸域→www 跳转；www 443 块 `root /var/www/html/www`，`try_files $uri $uri/ =404` 直接提供静态页
- **主站 www.yusteven.com**：Cloudflare 回源走 443（Full SSL，源站用 Cloudflare Origin 证书 `/etc/nginx/ssl/cloudflare.pem`）
- **缓存**：nginx 只给 2xx/3xx 加 `Cache-Control: public, max-age=600`（404 不加），仅作用于浏览器。刻意不配 Cloudflare Cache Rule，HTML 不走边缘缓存（`cf-cache-status: DYNAMIC`），Cloudflare 每次回源
- **Zero Trust Access**：团队域 `fftty.cloudflareaccess.com`，用 GitHub 登录，只有站长一个人能登录（所以不需要服务端邮箱白名单）。源站 443 对公网开放、Cloudflare 直连源站（非 tunnel），知道源站 IP 就能绕过 Access，所以**每个 Access 后面的服务都要在源站自己校验 Access JWT**，不能只靠边缘鉴权。校验代码 `lib/access.js` 在 pay-service 和 pc-service 里各一份、内容相同，改一处要同步另一处。务必检查 `type === 'app'`（登录跳转 URL 里那个公开的 `type: "meta"` 令牌签名和 aud 都对）
- **pay.yusteven.com**：Full SSL + Access，nginx 反代 `127.0.0.1:3003`，AUD 写在 `pay-service/ecosystem.config.js`
- **pc.yusteven.com**：Full SSL + Access，nginx 反代 `127.0.0.1:3004`（`/etc/nginx/sites-available/pc.yusteven.com`），AUD 填在 `pc-service/.env`。访问者城市/坐标来自 Cloudflare Managed Transform「Add visitor location headers」（已开启）
- AUD 不是机密：未登录访问时登录跳转 URL 里的 `kid=` 就是它
- Cloudflare Speed Brain 可能在空闲后预加载路由器固件页，如遇 `/cgi-bin/cgi?req=twz` 跳转，在 Cloudflare 仪表板禁用 Speed Brain（nginx 已对 `/cgi-bin/` 返回 403）
