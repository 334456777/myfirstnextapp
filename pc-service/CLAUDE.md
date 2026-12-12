# pc-service

pc.yusteven.com：远程按电脑电源键。服务调用 `/usr/local/bin/pcpower`（树莓派 → USB 串口 → Arduino Uno → 继电器 → 主机电源键），端口 3004、只监听 127.0.0.1。边缘配置（Nginx / Cloudflare Full SSL + Zero Trust Access）见仓库根 `CLAUDE.md`。

## 绝对不要做的事

- **不要运行真实的 `pcpower`**，任何子命令都不行，`status`/`ping` 也不行。开发和测试一律用 `test/fixtures/fake-pcpower`（stub，模仿真实脚本的输出与退出码）
- 不要对线上服务（pm2 的 `pc-service`）发带有效 Access 令牌的请求。不带令牌的请求只会得到 401/503，不会触发 pcpower，可以用来做健康检查
- 不要去掉源站的 JWT 校验，理由见下

## 安全模型

- **源站必须自己校验 Access JWT**（`lib/access.js`）。源站 443 对公网开放，Cloudflare 直连源站，没走 tunnel，所以知道源站 IP 就能带 `Host: pc.yusteven.com` 绕过 Access。每个请求都要验 `Cf-Access-Jwt-Assertion`：RS256 签名（公钥取自 `https://<team>/cdn-cgi/access/certs`）、`iss`、`aud`、**`type === 'app'`**、有效期、`email`。`type` 检查不能删：未登录访问时，Cloudflare 会在登录跳转 URL 里发一个同私钥签名、aud 也相同的 `type: "meta"` 令牌，谁都能拿到
- 校验失败即拒绝：没配 `ACCESS_AUD` 返回 503，拉不到公钥也是 503；认证不过的请求永远不会调用 pcpower
- `ALLOWED_EMAILS`（`.env`）是可选的邮箱白名单，留空：Access 用 GitHub 登录，只有站长一人能登录
- `lib/access.js` 与 `pay-service/lib/access.js` 是同一份代码，改一处要同步另一处
- POST 要求 `Origin` 等于 `PUBLIC_ORIGIN`，并且 `Content-Type: application/json`（防 CSRF）；页面 CSP 用每请求 nonce

## 防误操作（远程使用的关键）

- **expect 校验**：客户端把确认时看到的状态（online/offline/unknown）发给服务端。服务端在同一临界区里先实时跑一次 `pcpower status`，状态不一致就不按（`state-changed`）。这样可以避免「页面显示已关机，实际已被开机，短按反而关机」
- **幂等**：每次按键带一个 `requestId`。服务端先查内存（还在执行的同一请求会等到同一个结果），再查落盘的操作记录（`History.findByRequestId`），所以**服务重启过**再用同一 requestId 重试也不会再按一次；同一 requestId 换成别的操作返回 409
- 同一时间只允许一个操作，进行中再来的请求直接拒绝，不排队。按键后的冷却按「按了什么、按前电脑什么状态」分开（2026-12-01 线上实测：关机约 7 秒 ping 不通，开机 30 / 82 秒才上线），冷却期间两个电源按钮都不能按，STOP 不受限制：
  - **开机（短按，按前无响应）：冷却到观察到上线为止，最多 120 秒**（`onCooldownMs`；`endWatch` 确认上线时提前解锁）。开机途中 ping 一直不通，按前的 expect 校验拦不住第二次按键，只能靠冷却
  - 关机（短按，按前在线）15 秒（`offCooldownMs`）；强制关机（及 ≥4 秒的长按）30 秒（`forceCooldownMs`）
  - 按前状态未知：不知道是开是关、也没法观察，固定 90 秒（`unknownCooldownMs`）；确定没按下去（executed: no）只防连点 5 秒（`cooldownMs`）
  - 快照里的 `cooldownKind`（force / on / off / unknown / retry）/ `cooldownTotalMs` 告诉页面是哪种冷却、总长多少（悬停提示的原因、按钮底部的冷却进度条；开机那种会提前结束）
- 不做「中止进行中的按键」：pcpower 在整个脉冲期间持有 flock，插不进 STOP
- 按键成功后，服务端每 3 秒查一次状态，最多 5 分钟；连续 2 次读到新状态才把「N 秒后上线/关机」写进记录。观察在服务端跑，和网页是否开着无关

## 从网页按下到 pcpower 往串口发信号（链路与延迟）

1. 页面：滑到头松手 → 本地核对「展开时看到的状态」和当前状态一致 → 立刻 `POST /api/press`（无防抖、无排队）
2. nginx → Node：校验 Access JWT（公钥缓存 1 小时，只在没见过的 kid 时去拉）→ Origin / Content-Type → 参数 → 幂等（内存 + 落盘记录）
3. 控制器：`active` / 冷却检查 → 记一条「执行中」→ 进入串行队列（如果页面轮询的 `pcpower status` 正在跑，等它结束，最多约 1 秒）→ **实时 `pcpower status`（必要的安全检查，不用缓存）**：电脑在线时几毫秒，关着时要等 ping 超时约 1 秒 → 状态和确认时不一致就不按 → `pcpower short/force`
4. pcpower：拿 flock → stty → 打开串口 → PING/PONG 握手（Uno 就绪时一来一回几毫秒；-hupcl 不会让 Uno 复位）→ 发 `PULSE`

- 延迟主要来自第 3 步的状态 ping（电脑关着时约 1 秒）和可能的排队；这是防止「以为关着、其实开着，一按反而关机」的必要检查，必须保留
- 不会重复：页面一次确认只发一次（确认后立刻收回滑块）；同一 requestId 去重（含服务重启）；同一时间只允许一个操作；按键后冷却（开机等到上线、关机 15 秒、强制关机 30 秒）
- 页面上的状态有 2.5 秒缓存（多个页面共享），只影响显示，**按键前的检查永远是实时的**

## 页面

### 原则

- **页面上不放说明性小字**：没有副标题、按钮下的说明、时区提示、「已登录…」、「暂无记录」。说明写成 HTML 注释（见各区块上方）或 JS 注释，含义靠布局、图标、颜色、进度条、小标签表达；确实需要的细节放悬停提示（`title`）或操作记录的详情里。加新功能也照这个原则
  - 冷却：按钮上的「N 秒」小标签 + 按钮底部逐渐缩短的进度条，原因（刚强制关机 / 等电脑上线 / 刚关机）在悬停提示
  - 观察结果：记录标题旁的小标签（「3 秒后上线」/「观察中」…），完整文字在悬停提示
  - **不显示括号**：服务端的 label / message 带括号说明（「开机（短按电源键）」），页面用 `plain()` 去掉括号部分再显示
  - 操作记录的详情：没有文字标签，每行「图标 + 值」（时间、执行前状态、账号、IP、位置〔有坐标时是地图链接〕、设备、Ray、pcpower 用时、记录编号），字段名在悬停提示；和标签重复的「结果 / 是否执行 / 观察结果」不列；没成功时原因放在带底色的框里
  - 已登录的账号、IP、位置：「退出登录」的悬停提示
- 状态只显示「电脑在线 / 电脑无响应」那一行，不加「N 秒前检查」之类的附加行：每次轮询都在变，会闪
- 平铺：除了每条操作记录的详情，其他内容都直接显示，不折叠
- **底部提示（toast）只用于不是用户刚点出来的事**：按键后的观察结果、滑块展开期间状态自己变了 / 别的设备开始了操作、断网后查明的结果。用户自己点的操作不弹（结果看状态框、按钮和新增那条高亮闪烁的记录）；没成功又不留记录的（请求被服务端直接拒绝、确认时状态刚变）让按钮闪一下红色（`flashBad`）
- 布局：手机单列；≥900px 两栏（左边状态和按键，滚动时固定；右边操作记录）。退出登录在右上角，没有页脚
- 凸起的东西共用同一种边缘 `--edge`：卡片（状态框、操作记录框）、每条操作记录、顶部提示条、开机/关机和强制关机按钮、小按钮（退出登录、Uno、清空、提示条里的按钮）。光从左上方来：左边和上边一道 1px 亮边，右边和下边一道 1px 的清晰影子（不模糊），都在边框外面。四条边都要有光影，只有底边一道影子看起来不像凸起；不用模糊的投影，四周一圈模糊阴影看起来像边框外加了阴影；框里面不加阴影，向内的阴影看起来像凹陷；表面纯色，不加渐变
- 两张卡片的底色和页面一样（`--bg`），里面的每条记录、Uno、清空是白色（`--surface`）：白色亮边只有压在比它暗的底色上才看得出，卡片是白色时卡片里的亮边会消失
- 凸起的框和小按钮都有明显的描边 `--stroke`（深浅和电源按钮的有色描边相当）。按钮按下时不缩放，只把凸起收平；灰掉时也收平
- 所有可点的东西（按钮、操作记录的标题行、「退出登录」）`user-select: none`：连续点击不会把文字选成蓝色
- 页面不提供自定义按住时长和 STOP（松开继电器）。服务端 API 支持 `pulse` / `stop`，页面不发

### 不能有跳动，动画能中途打断

- 整页不显示滚动条（`scrollbar-width: none` + `::-webkit-scrollbar`）：页面变长时滚动条出现会把整页往左挤
- 电源按钮行高固定 56px、按钮内容 `nowrap`（窄了就裁掉），展开 / 收起滑块时整行高度不变
- 状态卡片里的进度用 `grid-template-rows: 0fr ↔ 1fr` 做高度过渡，不要用 `hidden` 瞬间显示或隐藏
- 按钮 ↔ 滑块的变形用 CSS 过渡（再点一下就从当前尺寸反向走）；拖动 / 回弹时 `.dragging` **只去掉 transform 的过渡**，尺寸过渡照常——否则变形途中按住拖会瞬间跳到终点
- 操作记录展开 / 收起用 Web Animations 改 `.det-body` 的高度，动画中途再点从当前高度反向；内边距放在里层 `.det-inner`，否则高度从 0 开始时会先冒出一截内边距

### 开机/关机和强制关机：滑块确认，不用弹窗

- 点按钮 → **按钮本身缩成扁的白色滑块**（80×46，宽大于高，上下左右各留 5px）停在滑槽起点，滑槽在它身后露出来。没有单独的「取消」按钮，也没有单独的滑块元素：展开时 `<button>` 就是滑块（`role=slider`）
- 开机/关机：按钮在左，**从左往右**滑；强制关机：按钮在右，**从右往左**滑（`data-dir="rtl"`，`.act-force > .btn` 靠右）
- 拖到另一头（≥95%）松手才执行；半路松手回弹；**轻点滑块（移动 ≤4px）= 取消**，变回按钮，滑块随尺寸过渡回到起点；被系统打断（pointercancel）一律不执行。拖动 / 轻点 / 键盘处理过后紧跟的 click 会被吞掉（`consumeClick()`），不会再触发展开或取消；这个窗口在新的一次 pointerdown 时清掉，否则轻点滑槽取消后马上点按钮会被误吞
- **只有按住滑块本身才能拖**（防误触）：在滑槽上按住拖什么都不做；轻点滑槽 = 点了别处 = 取消。滑槽不设 `touch-action: none`，手机上从滑槽开始划照常滚动页面
- 键盘：方向键按滑动方向前进 / Home / End，到头按回车确认，Esc 收起
- **展开 3 秒没有操作就收回成按钮**（`ARM_IDLE_MS`）；拖动中、鼠标停在滑块或滑槽上时不收回，移开后重新计时。只认 `pointerType === 'mouse'`：iPhone 点过之后会一直保持 :hover，不能用 :hover 判断。展开期间电脑状态变了、有别的操作开始或登录失效都会收起
- 外观：
  - 按钮纯色，只在边缘做凸起（`--edge`）。按下 / 灰掉时边缘收平（`box-shadow: none`）；展开后的白色滑块保持凸起
  - 文字一样大（21px）、圆角一样（`.btn` 的 12px）；平时白底 + 强调色（橙 / 红，`--tone`）文字，鼠标悬停或键盘聚焦时渐变成实心；手机没有悬停，一直是白底
  - 不做颜色深浅的视觉补偿（给开机/关机加描边、加粗图标来抵消橙色比红色浅）
- 滑槽：
  - **滑槽变色**，绿→黄→红，终点的红就是强制关机按钮的红（`color-mix(in oklch, var(--danger) p%, 绿)`，深色模式跟着变）；滑块白色，箭头和滑槽同色
  - 滑槽上写「滑动来开机 / 关机 / 短按电源键 / 强制关机」（17px，比正文大 2px），带一道高光扫过文字（`.shine`：半透明白字 + `background-clip: text` 的亮带，方向跟滑动方向一致；减弱动态效果时不扫）。文字不随滑块位置变淡，滑块滑过时直接盖住它
  - **滑槽不淡入淡出**：它就像一直压在按钮下面——展开时立刻 `visibility: visible`，按钮缩成滑块把它露出来；收起时等按钮长回去盖住（0.3 秒）后才隐藏。所以这两个按钮灰掉时不能用半透明（否则滑槽会透出来），用不透明的浅色文字和边框（`.act > .btn:disabled`）
- 刚打开页面、第一次状态还没回来时，开机/关机按钮先显示「关机」（按钮灰着，拿到状态后再按在线/无响应改成关机/开机）；状态未知（ping 出错）时显示「短按电源键」

### 点「任何别的地方」都还原

滑块和「确认清空」共用 `dismissables` 这套规则：点别处还原，点到的按钮 / 链接照常生效（比如点 Uno 同时开始测试、点另一个电源按钮就切过去）。

- 用 document 捕获阶段的 pointerdown + pointerup 判断「轻点」（移动 ≤10px）：滚动 / 拖选不算；禁用的按钮不派发 click 但派发 pointer 事件，所以点灰掉的按钮也算。**不要用 click 判断**：鼠标拖选后松手，浏览器会在共同祖先上补一个 click
- 正在拖滑块时（多指）别处的触碰不算；右键、Tab 把焦点移走（focusout；在别处按下引起的焦点离开交给松手判断）、切到别的标签页 / App（visibilitychange）、窗口失去焦点（blur）都还原

### 其他控件

- 操作记录标题旁的「清空」：点一下变红「确认清空」，再点才清空（不弹窗）。和滑块一样 3 秒没有操作就还原（鼠标停在按钮上不还原），点别处 / Tab 走开 / 切后台也还原。服务端 `POST /api/history/clear`，有按键进行中时 409；清掉的记录并进备份 `data/history.json.cleared`（`History.clear()`），只留最新的 100 条，误点可手动恢复
- 状态框右侧的「Uno」按钮：连接测试（`pcpower ping`，不动继电器）。平时没有指示；测试中图标闪，通过整个按钮渐变成绿（5 秒）、失败变红（10 秒），然后渐变回原样。亮起 0.3 秒；回原样比亮起慢，1.6 秒 ease-in-out，和新增记录最后一次闪烁的淡出一样。回原样时临时切到 `data-result="fade"` 才用慢过渡，渐变完再去掉，平时悬停变边框色不受影响（JS `UNO_FADE_MS` 与 CSS 一致）。**每次测试都写进操作记录**（`action: 'ping'`，标签「正常 / 失败 / 未测试」，`lib/pcpower.js` 的 `unoCheck({ who })`）
- 每条操作记录是一个凸起的框，标题行（`<summary>`，名称 + 标签 + 时间）就是展开详情的开关。收起时框里只有这一行，点框的任何地方都展开；展开后点标题行收起，详情里的文字可以选中、地图链接照常能点。鼠标悬停时框的边框变色，按下时凸起收平
- 新增的操作记录（本机或其他设备按的都算；首次打开页面时已有的不算）会高亮闪三下，再淡出，共 3.6 秒（CSS `h-flash`，JS `FLASH_MS`，两处要一致）。记录列表每次有更新都会整体重建，所以用负的 `--flash-delay` 接着播放；`prefers-reduced-motion` 下只淡出、不闪
- 悬停变色用 `@media (hover: hover)`，手机不触发

## 结构

- `server.js`：`createHandler(deps)`（依赖注入，便于测试）+ `main()`（读 env / `.env`、优雅退出）。零运行时依赖（node:http）
- `lib/pcpower.js`：串行化调用 pcpower、超时、结果分类（`outcome` + `executed: yes/no/unknown`，依据是 pcpower 源码里的退出码和提示语，见 `classifyPress` / `classifyPing` / `parseStatus`）、状态缓存、按键后观察
- `lib/history.js`：操作记录，存成一个 JSON 文件（`data/history.json`，原子写，最多 1000 条，含 IP 和位置，私有、不入库）；清空掉的记录在 `data/history.json.cleared`，最多 100 条
- `lib/visitor.js`：从 Cloudflare 请求头取 IP 和位置。城市、经纬度等需要在 Cloudflare 开启 Managed Transform「Add visitor location headers」
- `public/index.html`：**单文件页面**（内联 CSS + JS，`__CSP_NONCE__` 占位），标题 PowerPC，服务启动时读一次，改完要 `pm2 restart pc-service`

## 命令

```bash
npm test       # node:test：access / pcpower 控制层 / HTTP 集成，全部走 fake-pcpower
npm run dev    # http://127.0.0.1:3214：假 pcpower（模拟开关机）+ 跳过 Access + 临时记录文件
```

- 改了 pcpower 脚本的输出文案或退出码，要同步改 `classifyPress` / `classifyPing` / `parseStatus` 和 fake-pcpower
- 部署：`pm2 restart pc-service`（pm2 先发 SIGINT，服务会等进行中的按键做完再退出）

## 在浏览器里检查页面

- 本机 Chromium 打不开网页，用 Firefox：`/usr/bin/firefox --headless --screenshot out.png --window-size=390,1400 http://127.0.0.1:3214/`（先 `npm run dev`），或 puppeteer-core 驱动 `/usr/bin/firefox`
- 页面 CSP 禁止 `eval`/`Function()` 和注入 `<style>`：Puppeteer 的 `waitForFunction` 用不了，改为在 Node 侧轮询 `page.evaluate`；试样式用 CSSOM（`el.style.setProperty`）
- headless Firefox 在这台 Pi 上是 `hover: none`，测悬停要设 `ui.primaryPointerCapabilities` / `ui.allPointerCapabilities` = 6
- 检查动画有没有跳动：操作后立刻把 `document.getAnimations().filter(a => a.playState !== 'finished')` 全部 `pause()`，再逐帧设 `currentTime` 测量位置或截图；别把已经播完的动画也倒回去，否则截图会有假象
