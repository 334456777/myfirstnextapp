# pc-service

pc.yusteven.com：在网页上远程按电脑的电源键。

树莓派上的 `/usr/local/bin/pcpower` 通过 USB 串口让 Arduino Uno 吸合继电器，继电器并在主板的电源键针脚上。本服务把 pcpower 包成一个只有站长能登录的网页：看电脑在不在线、开机 / 关机、强制关机、测试 Uno 连接，每次操作都写进操作记录。

```
浏览器 → Cloudflare（Zero Trust Access，GitHub 登录）→ nginx → 127.0.0.1:3004（本服务）
       → pcpower → USB 串口 → Arduino Uno → 继电器 → 主板电源键
```

## 功能

- **状态**：`pcpower status`（ping 电脑）判断「在线 / 无响应」。「无响应」可能是关机了，也可能是网络或防火墙不通
- **开机 / 关机**：短按电源键 0.3 秒。电脑开着时是 Windows 正常关机，关着时开机
- **强制关机**：按住电源键 6 秒，等同直接断电，只在电脑卡死时用
- **滑动确认**：点电源按钮后，按钮缩成滑块，滑到另一头松手才执行（开机 / 关机往右滑，强制关机往左滑）。轻点滑块、3 秒不动、按 Esc 或点页面别处都会取消
- **Uno 测试**：`pcpower ping`，只和 Uno 握手，不动继电器
- **操作记录**：每次按键和 Uno 测试都记下结果、账号、IP、大致位置、设备和 pcpower 输出。按键后服务端每 3 秒查一次状态、最多 5 分钟，把「N 秒后上线 / 关机」写进那条记录（和网页是否开着无关）。记录可以清空，清掉的进备份文件

## 安全和防误操作

- **源站校验 Access JWT**（`lib/access.js`）：源站 443 对公网开放，知道源站 IP 就能绕过 Cloudflare Access 直连，所以每个请求都要验 `Cf-Access-Jwt-Assertion` 的签名、`iss`、`aud`、`type === 'app'`、有效期和邮箱。没配置 `ACCESS_AUD` 或拉不到公钥时一律返回 503；认证不过的请求不会调用 pcpower
- POST 要求 `Origin` 等于 `PUBLIC_ORIGIN`、`Content-Type: application/json`；页面的 CSP 用每个请求不同的 nonce；服务只监听 127.0.0.1
- **按键前实时核对状态**：页面把确认时看到的状态（`expect`）发给服务端，服务端按键前再跑一次 `pcpower status`，不一致就不按。避免「页面显示已关机，实际已被开机，短按反而关机」
- **不重复按**：每次按键带一个 `requestId`，网络中断后用同一个重试，服务端从内存或落盘的记录里认出来，服务重启过也不会再按一次
- 同一时间只允许一个操作，进行中再来的请求直接拒绝。按键后冷却：开机等到观察到电脑上线（最多 120 秒），关机 15 秒，强制关机（及按住 ≥4 秒）30 秒；按键前状态未知时 90 秒，确定没按下去时 5 秒
- 按键进行中不能中止：pcpower 在整个按键期间持有锁

## 接口

都要带有效的 Access 令牌（经 Cloudflare 访问时自动带上）。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/` | 页面 |
| GET | `/api/state?hv=<记录版本>` | 电脑状态、进行中的操作、冷却、按键后的观察；记录版本和 `hv` 不同时附带最近 50 条记录 |
| POST | `/api/press` | `{ action, expect, requestId, ms? }`。`action`：`short` / `force` / `pulse`（`ms` 为 1–10000）/ `stop`（松开继电器）；`expect`：`online` / `offline` / `unknown`；`requestId`：8–64 位字母、数字或 `-` |
| POST | `/api/uno-check` | `{}`：Uno 连接测试 |
| POST | `/api/history/clear` | `{}`：清空操作记录，有操作进行中时返回 409 |

页面只发 `short` 和 `force`；`pulse` 和 `stop` 只能通过接口调用。

## 配置

| 环境变量 | 默认值 | 说明 |
|----------|--------|------|
| `PORT` / `HOST` | `3004` / `127.0.0.1` | 监听地址 |
| `PCPOWER_BIN` | `/usr/local/bin/pcpower` | pcpower 路径 |
| `PUBLIC_ORIGIN` | `https://pc.yusteven.com` | POST 允许的 `Origin` |
| `HISTORY_PATH` | `data/history.json` | 操作记录文件，最多 1000 条；清空的记录在同目录 `history.json.cleared`，最多 100 条 |
| `ACCESS_TEAM_DOMAIN` | — | Access 团队域，例如 `<team>.cloudflareaccess.com` |
| `ACCESS_AUD` | — | Access 应用的 Application Audience (AUD) Tag |
| `ALLOWED_EMAILS` | 空 | 可选，逗号分隔的邮箱白名单；留空时放行所有通过 Access 的身份 |

`ecosystem.config.js` 里是 pm2 的配置和不变的环境变量；`ACCESS_AUD`、`ALLOWED_EMAILS` 写在同目录的 `.env`（照 `.env.example` 复制，不入库）。访问者的城市和坐标来自 Cloudflare Managed Transform「Add visitor location headers」，是按 IP 推算的近似位置。

操作记录含 IP 和位置，`data/` 不入库。

## 开发和测试

需要 Node.js ≥ 22，没有运行时依赖。

```bash
npm test      # node:test：Access 校验、pcpower 控制层、操作记录、HTTP 集成
npm run dev   # http://127.0.0.1:3214
```

- **测试和开发都不调用真实的 pcpower**，一律用 `test/fixtures/fake-pcpower`：它模仿真实脚本的输出和退出码，用一个文件模拟电脑开关机
- `npm run dev` 跳过 Access 校验，记录写在临时目录。可调的环境变量：`DEV_PORT`（端口）、`DEV_PC_STATE=on|off`（电脑初始状态）、`FAKE_PCPOWER_MODE`（模拟故障：`busy` / `nouno` / `noack` / `unoerr` / `noserial` / `hang` / `garbled`）

## 部署

```bash
pm2 restart pc-service
```

页面在服务启动时读一次，改了 `public/index.html` 也要重启。pm2 先发 SIGINT，服务等进行中的按键做完（最多 25 秒）再退出。首次部署：`pm2 start ecosystem.config.js && pm2 save`。nginx 配置在 `/etc/nginx/sites-available/pc.yusteven.com`，把 pc.yusteven.com 反代到 `127.0.0.1:3004`。

## 文件

| 文件 | 内容 |
|------|------|
| `server.js` | HTTP 路由、参数校验、幂等、启动和优雅退出 |
| `lib/pcpower.js` | 串行调用 pcpower、超时、结果分类、状态缓存、冷却、按键后观察 |
| `lib/history.js` | 操作记录：JSON 文件，原子写 |
| `lib/access.js` | Cloudflare Access JWT 校验，和 `pay-service/lib/access.js` 是同一份代码 |
| `lib/visitor.js` | 从 Cloudflare 请求头取访问者的 IP 和位置 |
| `public/index.html` | 单文件页面（内联 CSS 和 JS） |
| `dev.js` | 本地开发入口 |
| `test/` | 测试和假 pcpower |

页面的交互规则和维护时要注意的地方见 [CLAUDE.md](CLAUDE.md)。
