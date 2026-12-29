# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 仓库结构

这是一个多服务仓库：

1. **主页**（www.yusteven.com）：`www/index.html` 单文件静态页，Cloudflare Workers 静态资源直接提供，无后端
2. **pay-service**（pay.yusteven.com）：独立的月度预算账单服务，详见 `pay-service/CLAUDE.md`（在该目录工作时自动加载；注意其页面是刻意的单文件 `index.html` 设计，勿拆分）。线上跑的是 `cloudflare/pay/` 里的 Worker，页面和 Access 校验代码直接引用 `pay-service/`
3. **cloudflare/**：各站的 Worker 代码和部署配置，见下面「部署到 Cloudflare」
4. **pc-service**（pc.yusteven.com，仍在树莓派上）：远程按电脑电源键（调用 `/usr/local/bin/pcpower` → Uno 继电器），零依赖 Node 服务，端口 3004，详见 `pc-service/CLAUDE.md`。**绝不要运行真实的 `pcpower`**（任何子命令都不行），测试和开发一律用 `pc-service/test/fixtures/fake-pcpower`
5. **监控仪表板（已下线）**：`nextjs-app/` 前端 + `backend/` 两个 Express 服务，2026-11-27 起停止运行，代码保留备查

各服务独立端口、独立部署，互不依赖。

- 提交信息用 Conventional Commits 风格、带 scope，例如 `fix(pay-service): ...`
- `AGENTS.md` 是本文件的软链接——只改 CLAUDE.md 即可，别新建 AGENTS.md
- GitHub 仓库：`334456777/myfirstnextapp`

---

## 站点 ↔ 文件对照

2026-12-29 起，除 pc 和 games 外，所有站点都从树莓派迁到了 Cloudflare Workers。**改完文件不会自动上线**，必须部署（表中的命令，在 `cloudflare/<站>/` 目录下运行）；推到 GitHub 也不会触发部署。

| 域名 | 怎么提供 | 要改的文件 | 部署 |
|---|---|---|---|
| www.yusteven.com | Worker `yusteven-www`，纯静态资源 | `www/index.html`（标题变幻那段由 `tools/title-morph/` 生成）；响应头 `www/_headers` | `cloudflare/www`：`npm run deploy` |
| yusteven.com | Worker `yusteven-apex`，301 到 www | `cloudflare/apex/src/index.js` | `cloudflare/apex`：`npm run deploy` |
| pay.yusteven.com | Worker `yusteven-pay` + D1 `yusteven-pay`，前面有 Access | 页面 `pay-service/public/index.html`；后端 `cloudflare/pay/src/` | `cloudflare/pay`：`npm run deploy` |
| files.yusteven.com | Worker `yusteven-files` + R2 `yusteven-files`，Basic Auth | 目录页模板 `share/Nginx-Fancyindex/{header,footer,404}.html`；逻辑 `cloudflare/files/src/` | `cloudflare/files`：`npm run deploy`。增删分享的文件不用部署，见下文 |
| live.yusteven.com（Owncast 直播） | Worker `yusteven-live` 提供首页抢先显示和离线页，其余经 Cloudflare Tunnel 回源到 Windows 电脑的 `10.0.1.3:8081` | `cloudflare/live/src/`（离线页是 `offline.html`） | `cloudflare/live`：`npm run deploy` |
| bark.yusteven.com | Worker `yusteven-bark` + D1 `yusteven-bark`，接口兼容 bark-server v2.3.5 | `cloudflare/bark/src/` | `cloudflare/bark`：`npm run deploy` |

以下站点的文件**不在本仓库**：

| 域名 | 提供方式 / 文件位置 |
|---|---|
| cards.yusteven.com（落差扑克牌占卜） | Worker `yusteven-cards`，纯静态资源（Astro 构建产物）；源码在 GitHub `334456777/cards-web`，构建与部署见该仓库的 CLAUDE.md |
| bot.yusteven.com（Telegram 机器人） | Worker `yusteven-bot` + KV `yusteven-bot`；代码由私有仓库 `334456777/telegrambot` 的 `packages/apps/workers-mk2` 构建，不能放进本仓库（本仓库是公开的） |
| pc.yusteven.com | **仍在树莓派上**，见「树莓派上剩下的」 |
| games.yusteven.com（疆域争霸，OpenFront 非官方修改版） | **仍在树莓派上**，见「树莓派上剩下的」 |

---

## 部署到 Cloudflare

用 Cloudflare 官方 CLI `cf`（1.4 以上，装在 `cloudflare/` 的依赖里，用 `npx cf`；全局的旧版 `cf` 没有这些命令）。每个站的配置是该目录的 `cloudflare.config.ts`。

```bash
cd cloudflare
npm install                          # 首次
npx cf auth whoami                   # 没登录就先 npx cf auth login
npm test                             # vitest：pay / bark / live
cd www && npm run deploy             # 部署某个站；先预检就在末尾加 -- --dry-run
```

- 看线上日志：`npx cf observability tail --worker yusteven-<站>`
- 在 Windows 上仓库路径别太深，超过约 260 个字符 `esbuild` / `workerd` 会启动失败
- 目前全部在免费套餐内。Worker 每次请求只有 10 ms CPU，所以 files 的 bcrypt 放在 Durable Object（`AuthGate`）里算，别挪回 Worker
- 给新域名绑 Worker 时，如果 DNS 里已有同名 A/CNAME 记录，部署会报 `code: 100117`，要先删掉那条旧记录再部署

**密钥只存在 Cloudflare 上，不入库**：files 的 `HTPASSWD`（`用户名:bcrypt 哈希`）、bark 的 `APNS_PRIVATE_KEY`。平时部署不用带密钥，已有的会保留。改 files 的密码（在 `cloudflare/` 下）：

```bash
node -e 'console.log(process.argv[1]+":"+require("bcryptjs").hashSync(process.argv[2],10))' 用户名 新密码
npx cf workers secrets update HTPASSWD --worker yusteven-files --type secret_text --text '上一行的输出'
```

**files 的文件**在 R2 存储桶里，增删立即生效（在 `cloudflare/` 下）：

```bash
npm run upload -- <本地文件> [站内路径]    # 任意大小，分片上传并校验，保留原修改时间
npx cf r2 objects list --bucket-name yusteven-files
npx cf r2 objects delete "videos/x.mp4" --bucket-name yusteven-files --force
```

**live 的隧道**：Windows 电脑上的系统服务 `Cloudflared`（开机自启），隧道名 `yusteven-pc`，回源规则存在 Cloudflare 上。live 的 DNS 是指向隧道的 CNAME，Worker 用路由 `live.yusteven.com/*` 挂在前面，**不能改成自定义域名**，否则 `fetch(request)` 回不到隧道。电脑关机或 Owncast 没开时显示离线页。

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
- 改完要部署才上线：`cd cloudflare/www && npm run deploy`（部署的就是整个 `www/` 目录，别往里放不该公开的文件）
- **缓存**：响应头 `Cache-Control: public, max-age=600`（在 `www/_headers`），浏览器缓存 10 分钟；部署后已访问过的人最多 10 分钟后看到新版，自己可强制刷新

---

## 监控仪表板（已下线：nextjs-app + backend）

2026-11-27 下线。以下路径和命令都是针对树莓派的，当时的状态：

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

## Zero Trust Access（pay、pc）

- 团队域 `fftty.cloudflareaccess.com`，用 GitHub 登录，只有站长一个人能登录（所以不需要服务端邮箱白名单）
- **服务自己也要校验 Access JWT**，不能只靠边缘鉴权。校验代码 `lib/access.js` 在 pay-service 和 pc-service 里各一份、内容相同，改一处要同步另一处；pay 的 Worker 引用的是 pay-service 那份。务必检查 `type === 'app'`（登录跳转 URL 里那个公开的 `type: "meta"` 令牌签名和 aud 都对）
- **pay.yusteven.com**：AUD 写在 `cloudflare/pay/cloudflare.config.ts`。Worker 关掉了 workers.dev 和预览地址，不留绕过 Access 的入口，别打开
- **pc.yusteven.com**：AUD 填在 `pc-service/.env`。访问者城市/坐标来自 Cloudflare Managed Transform「Add visitor location headers」（已开启）
- AUD 不是机密：未登录访问时登录跳转 URL 里的 `kid=` 就是它

---

## 树莓派上剩下的（pc、games）

树莓派计划下线，关机后这两个站就停用。

- **pc.yusteven.com**：nginx 反代 `127.0.0.1:3004`（pm2 `pc-service`），代码在 `pc-service/`；继电器插在树莓派 USB 上，没法上云。页面只在启动时读一次，改什么都要 `pm2 restart pc-service`
- **games.yusteven.com**：`/openfrontio/` 反代 pm2 `openfrontio`（主服务器 `:3000`，工作进程 `:3001`/`:3002`），其他路径 302 到 `/openfrontio/`；部署目录 `/home/yusteven/games/openfrontio`。源码在 GitHub `334456777/OpenFrontIO` 的 `self-hosted` 分支，部署脚本是 `deploy/self-hosted/deploy.sh`，以后再重新上线
- nginx 配置在 `/etc/nginx/sites-available/<域名>`（软链到 sites-enabled，不入库）；这两个域名的 DNS 是指向源站的 A 记录，Cloudflare 回源走 443（Full SSL，源站用 Cloudflare Origin 证书 `/etc/nginx/ssl/cloudflare.pem`）。源站 443 对公网开放，知道源站 IP 就能绕过 Access，所以 pc-service 必须自己校验 JWT
- 其他站的旧 nginx 配置和旧服务还留在树莓派上，但已经没有流量，改它们不会影响线上
