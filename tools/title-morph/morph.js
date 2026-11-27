// 标题字体变幻（由 tools/title-morph/generate.py 生成，勿手改）：每 __INTERVAL_S__s 随机换一款字体（不与最近 __AVOID__ 款重复），
// 字形轮廓直接插值变形、无模糊。停留时显示真实文字（内嵌字体）；变形期间隐藏文字，由 SVG 路径逐帧插值，结束换回文字。
// G = 各字体标题字符的轮廓（px，y 向下，原点 = 基线上的笔位），已合并重叠轮廓
(() => {
  const G = __GLYPHS__;
  const KEYS = __KEYS__;            // 与 h1 内各层 <span> 顺序一致
  const SPLIT = __SPLIT__;          // 此下标起为强调色字符（.dot）
  const MORPH = __MORPH__, HOLD = __HOLD__, N = 100;
  const NS = 'http://www.w3.org/2000/svg';
  const h1 = document.querySelector('h1');
  const layers = [...h1.querySelectorAll(':scope > span')];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const mk = (tag, cls, parent) => { const e = document.createElementNS(NS, tag); if (cls) e.setAttribute('class', cls); parent.appendChild(e); return e; };

  // 采样用的隐藏路径；变形用的覆盖层（正文一条路径、强调色一条路径）
  const probe = mk('path', null, mk('svg', 'probe', document.body));
  const stage = mk('svg', 'morph', h1);
  stage.setAttribute('aria-hidden', 'true');
  const pText = mk('path', null, stage), pDot = mk('path', 'dotp', stage);

  // 一条子路径 → 等弧长 N 点 + 有向面积 + 质心
  const contour = d => {
    probe.setAttribute('d', d);
    const len = probe.getTotalLength(), pts = new Float64Array(2 * N);
    for (let i = 0; i < N; i++) { const p = probe.getPointAtLength(len * i / N); pts[2 * i] = p.x; pts[2 * i + 1] = p.y; }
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
  // 旋转 b 的起点，使其与 a（各自去质心后）逐点距离平方和最小，避免变形时扭转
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

  // 量出某层每个字符的笔位 x 与共同基线 y（相对 h1），含字距调整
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

  const plan = (from, to) => {
    const A = measure(layers[from]), B = measure(layers[to]), fa = font(KEYS[from]), fb = font(KEYS[to]);
    const out = [];
    [...layers[from].textContent].forEach((ch, i) => {
      const a = fa[ch], b = fb[ch];
      for (const cls of ['fill', 'hole']) for (const [ca, cb] of pair(a[cls], b[cls], a.box, b.box)) {
        const pa = ca ? ca.pts : collapse(cb, b.box, a.box), pb = !cb ? collapse(ca, a.box, b.box) : ca ? align(ca, cb) : cb.pts;
        const s = new Float64Array(2 * N), e = new Float64Array(2 * N);
        for (let k = 0; k < N; k++) { s[2 * k] = pa[2 * k] + A.xs[i]; s[2 * k + 1] = pa[2 * k + 1] + A.y; e[2 * k] = pb[2 * k] + B.xs[i]; e[2 * k + 1] = pb[2 * k + 1] + B.y; }
        out.push({ accent: i >= SPLIT, s, e });
      }
    });
    return out;
  };
  const draw = (P, t) => {
    let dt = '', dd = '';
    for (const { accent, s, e } of P) {
      let d = 'M';
      for (let k = 0; k < N; k++) d += (k ? 'L' : '') + (s[2 * k] + (e[2 * k] - s[2 * k]) * t).toFixed(2) + ' ' + (s[2 * k + 1] + (e[2 * k + 1] - s[2 * k + 1]) * t).toFixed(2);
      d += 'Z';
      if (accent) dd += d; else dt += d;
    }
    pText.setAttribute('d', dt);
    pDot.setAttribute('d', dd);
  };
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  // 最近显示过的 AVOID 款（含当前，最新在末尾）不参与抽取：AVOID=2 时相邻和隔一个都不重复（不会出现 3-4-3）
  const AVOID = __AVOID__, recent = [0];
  const pick = () => { const pool = layers.map((_, i) => i).filter(i => !recent.includes(i)); return pool[Math.floor(Math.random() * pool.length)]; };
  const shown = i => { recent.push(i); if (recent.length > AVOID) recent.shift(); };
  let cur = 0;
  const morph = () => {
    const next = pick();
    if (reduce.matches) {   // 减弱动态效果：不做变形，直接换
      layers[cur].style.opacity = 0; layers[next].style.opacity = 1; cur = next; shown(next);
      return setTimeout(morph, MORPH + HOLD);
    }
    const t0 = performance.now(), P = plan(cur, next);   // 计时含规划耗时，节奏保持准确
    draw(P, 0);
    layers[cur].style.opacity = 0;
    h1.classList.add('morphing');
    const step = now => {
      const t = Math.min(Math.max((now - t0) / MORPH, 0), 1);
      draw(P, ease(t));
      if (t < 1) return requestAnimationFrame(step);
      layers[next].style.opacity = 1;
      h1.classList.remove('morphing');
      cur = next; shown(next);
      setTimeout(morph, HOLD);
    };
    requestAnimationFrame(step);
  };
  // 空闲时逐款预先采样字形，避免首次用到某款字体时卡一下
  const idle = window.requestIdleCallback || (f => setTimeout(f, 50));
  const warm = i => { if (i < KEYS.length) idle(() => { font(KEYS[i]); warm(i + 1); }); };
  document.fonts.ready.then(() => { warm(0); setTimeout(morph, HOLD); });
})();
