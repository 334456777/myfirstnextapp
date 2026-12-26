// 标题字体变幻（由 tools/title-morph/generate.py 生成，勿手改）：打开时随机一款，之后每 __INTERVAL_S__s 换一款（洗牌顺序：全部播完一轮再重洗），
// 字形轮廓直接插值变形、无模糊。
// 启用后标题**始终**由同一个 SVG 引擎绘制（静止与变形用同一套多边形，衔接完全连续、不会跳）；
// 文字层改为透明，只负责撑出布局（各款字体叠放取最大尺寸）、供读屏软件读取（首层）。无 JS 时仍显示首款字体的真实文字。
// G = 各字体标题字符的轮廓（px，y 向下，原点 = 基线上的笔位），已合并重叠轮廓
(() => {
  const G = __GLYPHS__;
  const KEYS = __KEYS__;            // 与 h1 内各层 <span> 顺序一致
  const SPLIT = __SPLIT__;          // 此下标起为强调色字符（.dot）
  const MORPH = __MORPH__, HOLD = __HOLD__, N = 256;   // N = 每条轮廓的采样点数（越大静止时越精细）
  const NS = 'http://www.w3.org/2000/svg';
  const h1 = document.querySelector('h1');
  const layers = [...h1.querySelectorAll(':scope > span')];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const mk = (tag, cls, parent) => { const e = document.createElementNS(NS, tag); if (cls) e.setAttribute('class', cls); parent.appendChild(e); return e; };

  // 绘制用的 SVG（正文一条路径、强调色一条路径）
  const stage = mk('svg', 'morph', h1);
  stage.setAttribute('aria-hidden', 'true');
  const pText = mk('path', null, stage), pDot = mk('path', 'dotp', stage);
  h1.classList.add('svg-on');   // 立即隐藏文字（与 font-display: block 一致），字体就绪后由 SVG 画出

  // 子路径（绝对坐标 M/L/H/V/Q/C/Z，由 fontTools SVGPathPen 生成）→ 细分成折线；曲线每段切 16 份，误差远小于 0.01px
  const flatten = d => {
    const tok = d.match(/[MLHVQCZ]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi), P = [];
    let i = 0, cmd = '', x = 0, y = 0;
    const n = () => +tok[i++];
    while (i < tok.length) {
      if (/^[A-Z]$/i.test(tok[i])) cmd = tok[i++].toUpperCase();
      if (cmd === 'Z') break;      // 每条子路径以 Z 结尾
      if (cmd === 'M' || cmd === 'L') { x = n(); y = n(); P.push(x, y); if (cmd === 'M') cmd = 'L'; }
      else if (cmd === 'H') { x = n(); P.push(x, y); }
      else if (cmd === 'V') { y = n(); P.push(x, y); }
      else if (cmd === 'Q') {
        const cx = n(), cy = n(), ex = n(), ey = n();
        for (let k = 1; k <= 16; k++) { const t = k / 16, u = 1 - t; P.push(u * u * x + 2 * u * t * cx + t * t * ex, u * u * y + 2 * u * t * cy + t * t * ey); }
        x = ex; y = ey;
      } else if (cmd === 'C') {
        const ax = n(), ay = n(), bx = n(), by = n(), ex = n(), ey = n();
        for (let k = 1; k <= 16; k++) { const t = k / 16, u = 1 - t; P.push(u * u * u * x + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * ex, u * u * u * y + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * ey); }
        x = ex; y = ey;
      } else throw new Error('unsupported path command ' + cmd);
    }
    return P;
  };
  // 一条子路径 → 等弧长 N 点 + 有向面积 + 质心
  const contour = d => {
    const P = flatten(d), m = P.length / 2, cum = new Float64Array(m + 1), pts = new Float64Array(2 * N);
    for (let k = 0; k < m; k++) { const j = (k + 1) % m; cum[k + 1] = cum[k] + Math.hypot(P[2 * j] - P[2 * k], P[2 * j + 1] - P[2 * k + 1]); }
    for (let i = 0, k = 0; i < N; i++) {   // 沿闭合折线按弧长等距取点
      const s = cum[m] * i / N;
      while (k < m - 1 && cum[k + 1] < s) k++;
      const j = (k + 1) % m, seg = cum[k + 1] - cum[k], f = seg > 0 ? (s - cum[k]) / seg : 0;
      pts[2 * i] = P[2 * k] + (P[2 * j] - P[2 * k]) * f; pts[2 * i + 1] = P[2 * k + 1] + (P[2 * j + 1] - P[2 * k + 1]) * f;
    }
    let a = 0, cx = 0, cy = 0, mx = 0, my = 0;
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, x0 = pts[2 * i], y0 = pts[2 * i + 1], x1 = pts[2 * j], y1 = pts[2 * j + 1], c = x0 * y1 - x1 * y0;
      a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c; mx += x0; my += y0;
    }
    a /= 2;
    return Math.abs(a) > 1e-3 ? { pts, area: a, cx: cx / (6 * a), cy: cy / (6 * a) } : { pts, area: a, cx: mx / N, cy: my / N };
  };
  const reverse = c => { const p = c.pts, q = new Float64Array(2 * N); for (let i = 0; i < N; i++) { q[2 * i] = p[2 * (N - 1 - i)]; q[2 * i + 1] = p[2 * (N - 1 - i) + 1]; } return { ...c, pts: q, area: -c.area }; };

  // 字形：统一方向（最大轮廓面积为正），按方向分成实心 fill / 内孔 hole，记录包围盒
  const glyph = d => {
    let cs = d.split(/(?=M)/).filter(s => s.trim()).map(contour);
    const big = cs.reduce((m, c) => Math.abs(c.area) > Math.abs(m.area) ? c : m);
    if (big.area < 0) cs = cs.map(reverse);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of cs) for (let i = 0; i < N; i++) { const x = c.pts[2 * i], y = c.pts[2 * i + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { fill: cs.filter(c => c.area >= 0), hole: cs.filter(c => c.area < 0), box: { x0, y0, w: Math.max(x1 - x0, 1), h: Math.max(y1 - y0, 1) } };
  };
  const cache = {};
  const font = k => cache[k] ||= Object.fromEntries(Object.entries(G[k]).map(([ch, d]) => [ch, glyph(d)]));

  // 归一化质心（相对各自包围盒）+ 面积比 → 贪心配对；配不上的收缩到 / 生长自对应位置的一个点
  const nc = (c, b) => [(c.cx - b.x0) / b.w, (c.cy - b.y0) / b.h];
  const pair = (A, B, ba, bb) => {
    const cand = [];
    A.forEach((a, i) => B.forEach((b, j) => {
      const [ax, ay] = nc(a, ba), [bx, by] = nc(b, bb);
      cand.push([Math.hypot(ax - bx, ay - by) + 0.3 * Math.abs(Math.log(Math.abs(a.area) / Math.abs(b.area) || 1)), i, j]);
    }));
    cand.sort((p, q) => p[0] - q[0]);
    const ua = new Set(), ub = new Set(), out = [];
    for (const [, i, j] of cand) if (!ua.has(i) && !ub.has(j)) { ua.add(i); ub.add(j); out.push([A[i], B[j]]); }
    A.forEach((a, i) => ua.has(i) || out.push([a, null]));
    B.forEach((b, j) => ub.has(j) || out.push([null, b]));
    return out;
  };
  const collapse = (c, from, to) => { const [u, v] = nc(c, from), p = new Float64Array(2 * N); for (let i = 0; i < N; i++) { p[2 * i] = to.x0 + u * to.w; p[2 * i + 1] = to.y0 + v * to.h; } return p; };
  // 旋转 b 的起点，使其与 a（各自去质心后）逐点距离平方和最小，避免变形时扭转（只换起点，多边形本身不变）
  const align = (a, b) => {
    let best = 0, bestE = Infinity;
    for (let k = 0; k < N; k++) {
      let e = 0;
      for (let i = 0; i < N && e < bestE; i++) {
        const j = (i + k) % N, dx = (a.pts[2 * i] - a.cx) - (b.pts[2 * j] - b.cx), dy = (a.pts[2 * i + 1] - a.cy) - (b.pts[2 * j + 1] - b.cy);
        e += dx * dx + dy * dy;
      }
      if (e < bestE) { bestE = e; best = k; }
    }
    const q = new Float64Array(2 * N);
    for (let i = 0; i < N; i++) { const j = (i + best) % N; q[2 * i] = b.pts[2 * j]; q[2 * i + 1] = b.pts[2 * j + 1]; }
    return q;
  };

  // 量出某层每个字符的笔位 x 与共同基线 y（相对 h1，含字距调整）；字体就绪后对所有层量一次并缓存，保证前后帧一致
  const measure = el => {
    const o = h1.getBoundingClientRect(), r = document.createRange(), xs = [];
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) for (let i = 0; i < n.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); xs.push(r.getBoundingClientRect().left - o.left); }
    const s = el.appendChild(document.createElement('span'));
    s.style.cssText = 'display:inline-block;width:0;height:0';
    const y = s.getBoundingClientRect().top - o.top;
    s.remove();
    return { xs, y };
  };
  let pos;
  const place = (pts, p, i) => { const q = new Float64Array(2 * N); for (let k = 0; k < N; k++) { q[2 * k] = pts[2 * k] + p.xs[i]; q[2 * k + 1] = pts[2 * k + 1] + p.y; } return q; };

  // 静止画面：某款字体自己的多边形
  const still = f => {
    const g = font(KEYS[f]), out = [];
    [...layers[f].textContent].forEach((ch, i) => {
      for (const c of [...g[ch].fill, ...g[ch].hole]) { const q = place(c.pts, pos[f], i); out.push({ accent: i >= SPLIT, s: q, e: q }); }
    });
    return out;
  };
  // 变形计划：起点用 from 字体原多边形（与静止画面完全相同），终点为 to 字体多边形（仅旋转起点）
  const plan = (from, to) => {
    const fa = font(KEYS[from]), fb = font(KEYS[to]), out = [];
    [...layers[from].textContent].forEach((ch, i) => {
      const a = fa[ch], b = fb[ch];
      for (const cls of ['fill', 'hole']) for (const [ca, cb] of pair(a[cls], b[cls], a.box, b.box)) {
        const pa = ca ? ca.pts : collapse(cb, b.box, a.box), pb = !cb ? collapse(ca, a.box, b.box) : ca ? align(ca, cb) : cb.pts;
        out.push({ accent: i >= SPLIT, s: place(pa, pos[from], i), e: place(pb, pos[to], i) });
      }
    });
    return out;
  };
  const draw = (P, t) => {
    const dt = [], dd = [];
    for (const { accent, s, e } of P) {
      const o = accent ? dd : dt;
      o.push('M');
      for (let k = 0; k < 2 * N; k++) o.push((s[k] * (1 - t) + e[k] * t).toFixed(2));   // t=0/1 时精确等于端点
      o.push('Z');
    }
    pText.setAttribute('d', dt.join(' '));
    pDot.setAttribute('d', dd.join(' '));
  };
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  // 播放顺序：Fisher–Yates 洗牌后逐个取出，一轮内每款恰好出现一次，取完重洗；
  // 新一轮的第一款若与当前款相同，则与本轮最后一款对调，避免接缝处连续重复。
  // 打开页面时的初始字体就是第一轮的第一款（无 JS 时才固定显示首层）
  let cur, bag = [];
  const pick = () => {
    if (!bag.length) {
      bag = layers.map((_, i) => i);
      for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
      const top = bag.length - 1;   // 从末尾取
      if (bag[top] === cur) [bag[0], bag[top]] = [bag[top], bag[0]];
    }
    return bag.pop();
  };
  cur = pick();

  const morph = () => {
    const next = pick(), t0 = performance.now();   // 计时含规划耗时，节奏保持准确
    if (reduce.matches) {   // 减弱动态效果：不做变形，直接换
      draw(still(next), 0); cur = next;
      return setTimeout(morph, MORPH + HOLD);
    }
    const P = plan(cur, next);
    const step = now => {
      const t = Math.min(Math.max((now - t0) / MORPH, 0), 1);
      draw(P, ease(t));
      if (t < 1) return requestAnimationFrame(step);
      cur = next;
      setTimeout(morph, HOLD);
    };
    requestAnimationFrame(step);
  };

  document.fonts.ready.then(() => {
    try {
      pos = layers.map(measure);
      KEYS.forEach(font);   // 全部字形一次采样完（自写折线采样，总共几毫秒）
      draw(still(cur), 0);
    } catch (err) {         // 出错就退回真实文字，不影响显示
      h1.classList.remove('svg-on');
      throw err;
    }
    setTimeout(morph, HOLD);
  });
})();
