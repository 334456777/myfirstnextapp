// 标题字体变幻（源码；generate.py 压缩后写入页面，勿在页面里手改）：打开时随机一款，之后定时换一款（洗牌顺序：全部播完一轮再重洗），
// 字形轮廓直接插值变形、无模糊。
// 标题**始终**由同一个 SVG 引擎绘制（静止与变形用同一套多边形，衔接完全连续、不会跳）；真实文字透明，只供读屏 / 选中。
// 字符位置与轮廓都已离线算好，页面不需要加载这些字体，也不用等字体就绪或测量排版。
// G = 每款字体 [各字符笔位（0.01px）, 各不同字符的轮廓…]，轮廓编码见 generate.py 的 CompactPen；原点 = 基线上的笔位，y 向下
(() => {
  const G = __GLYPHS__;
  const TEXT = __TEXT__;            // 标题每个字符是第几个不同字符
  const SPLIT = __SPLIT__;          // 此下标起为强调色字符（.dot）
  const MORPH = __MORPH__, HOLD = __HOLD__, BASE = __BASE__, N = 256;   // N = 每条轮廓的采样点数（越大静止时越精细）
  const NS = 'http://www.w3.org/2000/svg';
  const h1 = document.querySelector('h1');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const mk = (tag, cls, parent) => { const e = document.createElementNS(NS, tag); if (cls) e.setAttribute('class', cls); parent.appendChild(e); return e; };

  // 绘制用的 SVG（正文一条路径、强调色一条路径）
  const stage = mk('svg', 'morph', h1);
  stage.setAttribute('aria-hidden', 'true');
  const pText = mk('path', null, stage), pDot = mk('path', 'dotp', stage);
  for (const p of [pText, pDot]) p.setAttribute('transform', 'scale(.01)');   // 坐标用 0.01px 整数，拼字符串更快

  // 一条轮廓（l = 曲线上的点，q = 控制点，坐标为与上一点的差、单位 0.1px）→ 细分成折线；曲线每段切 16 份，误差远小于 0.01px
  const flatten = d => {
    const P = [];
    let on = true, x = 0, y = 0, px, py, cx, cy, pending = false;   // p = 上一个曲线上的点，c = 未用掉的控制点
    const curve = (ex, ey) => {
      for (let k = 1; k <= 16; k++) { const t = k / 16, u = 1 - t; P.push(u * u * px + 2 * u * t * cx + t * t * ex, u * u * py + 2 * u * t * cy + t * t * ey); }
      px = ex; py = ey;
    };
    const tok = d.match(/[lq]|-?\d+/g);
    for (let i = 0; i < tok.length;) {
      if (tok[i] === 'l' || tok[i] === 'q') { on = tok[i++] === 'l'; }
      x += tok[i++] / 10; y += tok[i++] / 10;
      if (on) {
        if (pending) curve(x, y); else { P.push(x, y); px = x; py = y; }
        pending = false;
      } else {
        if (pending) curve((cx + x) / 2, (cy + y) / 2);
        cx = x; cy = y; pending = true;
      }
    }
    return { P, x, y };
  };
  // 一条子路径 → 等弧长 N 点 + 有向面积 + 质心
  const contour = P => {
    const m = P.length / 2, cum = new Float64Array(m + 1), pts = new Float64Array(2 * N);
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
    let ox = 0, oy = 0;   // 各轮廓的起点相对上一条轮廓的终点
    let cs = d.split('z').slice(0, -1).map(s => {
      const { P, x, y } = flatten(s);
      for (let i = 0; i < P.length; i += 2) { P[i] += ox; P[i + 1] += oy; }
      ox += x; oy += y;
      return contour(P);
    });
    const big = cs.reduce((m, c) => Math.abs(c.area) > Math.abs(m.area) ? c : m);
    if (big.area < 0) cs = cs.map(reverse);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of cs) for (let i = 0; i < N; i++) { const x = c.pts[2 * i], y = c.pts[2 * i + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { fill: cs.filter(c => c.area >= 0), hole: cs.filter(c => c.area < 0), box: { x0, y0, w: Math.max(x1 - x0, 1), h: Math.max(y1 - y0, 1) } };
  };
  const cache = {};
  const font = f => cache[f] ||= G[f].slice(1).map(glyph);   // 用到哪款才解码哪款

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

  const place = (pts, f, i) => { const q = new Float64Array(2 * N), x = G[f][0][i] / 100; for (let k = 0; k < N; k++) { q[2 * k] = pts[2 * k] + x; q[2 * k + 1] = pts[2 * k + 1] + BASE; } return q; };

  // 静止画面：某款字体自己的多边形
  const still = f => {
    const g = font(f), out = [];
    TEXT.forEach((ch, i) => {
      for (const c of [...g[ch].fill, ...g[ch].hole]) { const q = place(c.pts, f, i); out.push({ accent: i >= SPLIT, s: q, e: q }); }
    });
    return out;
  };
  // 变形计划：起点用 from 字体原多边形（与静止画面完全相同），终点为 to 字体多边形（仅旋转起点）
  const plan = (from, to) => {
    const fa = font(from), fb = font(to), out = [];
    TEXT.forEach((ch, i) => {
      const a = fa[ch], b = fb[ch];
      for (const cls of ['fill', 'hole']) for (const [ca, cb] of pair(a[cls], b[cls], a.box, b.box)) {
        const pa = ca ? ca.pts : collapse(cb, b.box, a.box), pb = !cb ? collapse(ca, a.box, b.box) : ca ? align(ca, cb) : cb.pts;
        out.push({ accent: i >= SPLIT, s: place(pa, from, i), e: place(pb, to, i) });
      }
    });
    return out;
  };
  const draw = (P, t) => {
    const dt = [], dd = [];
    for (const { accent, s, e } of P) {
      const o = accent ? dd : dt;
      o.push('M');
      for (let k = 0; k < 2 * N; k++) o.push(Math.round((s[k] * (1 - t) + e[k] * t) * 100));   // t=0/1 时精确等于端点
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
      bag = G.map((_, i) => i);
      for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
      const top = bag.length - 1;   // 从末尾取
      if (bag[top] === cur) [bag[0], bag[top]] = [bag[top], bag[0]];
    }
    return bag.pop();
  };
  cur = pick();

  // 停留期间就算好下一次变形，开始变形时不卡顿
  const next = () => {
    const to = pick(), P = plan(cur, to);
    setTimeout(() => {
      cur = to;
      if (reduce.matches) { draw(still(to), 0); return setTimeout(next, MORPH); }   // 减弱动态效果：不做变形，直接换
      let t0;
      const step = now => {
        const t = Math.min((now - (t0 ??= now)) / MORPH, 1);
        draw(P, ease(t));
        t < 1 ? requestAnimationFrame(step) : next();
      };
      requestAnimationFrame(step);
    }, HOLD);
  };

  try {
    draw(still(cur), 0);
  } catch (err) {         // 出错就退回真实文字，不影响显示
    h1.classList.remove('svg-on');
    throw err;
  }
  setTimeout(next);       // 先让首屏画出来
})();
