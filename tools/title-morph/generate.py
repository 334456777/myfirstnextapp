#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["fonttools>=4.40", "brotli", "skia-pathops", "uharfbuzz", "rjsmin"]
# ///
"""主页标题字体变幻 —— 生成 www/index.html 里三个标记区块。

离线生成工具，不参与部署：nginx 只提供 www/index.html，本脚本只是把生成结果写进去。
页面仍是单文件、无外部资源；字体与字形数据全部内嵌。

做什么：
  1. 从 Google Fonts css2 API 按 `text=` 取每款字体**只含标题字符**的子集 woff2
  2. 合并重叠轮廓后提取每个字符的字形轮廓，并用 HarfBuzz 排版算好每个字符的位置（含字距调整），供 SVG 绘制与变形
  3. 替换 index.html 中的标记区块：
       /* title-morph:css:begin … */ … /* title-morph:css:end */      首款字体 @font-face + 样式
       <!-- title-morph:html:begin … --> … <!-- title-morph:html:end -->  <h1>
       <!-- title-morph:js:begin … -->   … <!-- title-morph:js:end -->    变形脚本（morph.js 压缩后 + 字形数据）

用法（仓库根目录；依赖由 uv 按上方元数据自动安装）：
  uv run tools/title-morph/generate.py                 # 改 www/index.html
  uv run tools/title-morph/generate.py --dry-run       # 只下载、提取并打印统计，不写文件
  uv run tools/title-morph/generate.py path/to/index.html

改字体 / 字号 / 标题文字 / 节奏：编辑下方配置后重新运行。字体须为 Google Fonts 上的家族。
"""
import argparse
import base64
import io
import json
import pathlib
import re
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import rjsmin
import uharfbuzz as hb
from fontTools.pens.areaPen import AreaPen
from fontTools.pens.basePen import AbstractPen
from fontTools.pens.perimeterPen import PerimeterPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.removeOverlaps import removeOverlaps

# ───────────────────────── 配置 ─────────────────────────
TITLE = "yusteven"   # 标题正文
ACCENT = "."         # 末尾强调色部分（.dot，terracotta）；可为空
H1_PX = 32           # 与页面 h1 字号一致
SPACING_PX = -0.32   # 与页面 h1 的 letter-spacing 一致（-0.01em）
BOX_PX = 46.4        # 标题框高度，以及基线到框顶的距离：所有字体共用，切换时下方内容不会移动
BASELINE_PX = 33
INTERVAL_MS = 2500   # 换字体间隔
MORPH_MS = 1000      # 其中变形耗时
FONTS = [
    # (key, Google Fonts 家族名, 字重, 斜体, 视觉大小校正 em) —— 有 JS 时每次打开随机一款；第一款是无 JS 时显示的字体
    ("serif",     "Source Serif 4",     600, False, 1.00),
    ("playfair",  "Playfair Display",   700, True,  1.00),
    ("grotesk",   "Space Grotesk",      400, False, 1.00),
    ("mono",      "JetBrains Mono",     400, False, 1.00),
    ("caveat",    "Caveat",             600, False, 1.22),
    ("unbounded", "Unbounded",          300, False, 0.84),
    ("pixel",     "Pixelify Sans",      400, False, 1.00),
    ("fraktur",   "UnifrakturMaguntia", 400, False, 1.10),
    ("didone",    "Bodoni Moda",        500, False, 1.00),
    ("brush",     "Satisfy",            400, False, 1.10),
    ("condensed", "Oswald",             400, False, 0.92),
    ("scifi",     "Orbitron",           400, False, 0.90),
    ("slab",      "Roboto Slab",        400, False, 1.00),
    ("retro",     "Comfortaa",          500, False, 0.95),
    ("typewriter", "Courier Prime",     400, False, 1.00),
    ("rounded",   "Fredoka",            400, False, 1.00),
    ("dancing",   "Dancing Script",       500, False, 1.40),
    ("kaushan",   "Kaushan Script",       400, False, 1.00),
    ("sacramento","Sacramento",           400, False, 1.40),
    ("pen",       "Nothing You Could Do", 400, False, 1.10),
    ("yellowtail","Yellowtail",           400, False, 1.15),
    ("cookie",    "Cookie",               400, False, 1.24),
    ("aurore",    "La Belle Aurore",      400, False, 1.30),
    ("architect", "Architects Daughter",  400, False, 1.03),
    ("reenie",    "Reenie Beanie",        400, False, 1.24),
    ("neon",      "Warnes",               400, False, 0.90),
    ("terminal",  "VT323",                400, False, 1.14),
    ("uncial",    "Uncial Antiqua",       400, False, 0.93),
    ("macondo",   "Macondo",              400, False, 1.03),
    ("jacquard",  "Jacquard 24",          400, False, 1.15),
    ("eagle",     "Eagle Lake",           400, False, 0.94),
    ("elsie",     "Elsie",                400, False, 1.00),
    ("iceland",   "Iceland",              400, False, 1.26),
    ("wideslab",  "Stint Ultra Expanded", 400, False, 1.00),
    ("garamond",  "Cormorant Garamond",   600, True,  1.14),
    ("bedfort",   "Mr Bedfort",           400, False, 1.40),
    ("school",    "Borel",                400, False, 0.98),
    ("arizonia",  "Arizonia",             400, False, 1.40),
    ("grechen",   "Grechen Fuemen",       400, False, 1.38),
    ("kristi",    "Kristi",               400, False, 1.14),
    ("sueellen",  "Sue Ellen Francisco",  400, False, 1.27),
    ("swanky",    "Swanky and Moo Moo",   400, False, 1.40),
    ("redaction", "Redaction 35",         400, False, 0.98),
    ("outline",   "Ribeye Marrow",        400, False, 0.98),
    ("spirax",    "Spirax",               400, False, 1.00),
    ("twinkle",   "Twinkle Star",         400, False, 0.99),
    ("sofia",     "Sofia",                400, False, 1.04),
    ("tactile",   "Syne Tactile",         400, False, 0.92),
    ("novascript","Nova Script",          400, False, 0.90),
    ("bruno",     "Bruno Ace",            400, False, 0.90),
    ("western",   "Smokum",               400, False, 0.96),
    ("mystery",   "Mystery Quest",        400, False, 0.93),
]
# ────────────────────────────────────────────────────────

HERE = pathlib.Path(__file__).resolve().parent
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
TEXT = TITLE + ACCENT


def get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def fetch_subset(family: str, weight: int, italic: bool) -> bytes:
    axis = f"ital,wght@1,{weight}" if italic else f"wght@{weight}"
    url = ("https://fonts.googleapis.com/css2?family=" + urllib.parse.quote_plus(family) + ":" + axis
           + "&text=" + urllib.parse.quote(TEXT, safe="") + "&display=block")
    css = get(url).decode()
    srcs = re.findall(r"src:\s*url\((https://fonts\.gstatic\.com/[^)]+)\)\s*format\('woff2'\)", css)
    if len(srcs) != 1:
        sys.exit(f"{family}: 预期 1 个 woff2，实际 {len(srcs)} 个\n{css}")
    data = get(srcs[0])
    if data[:4] != b"wOF2":
        sys.exit(f"{family}: 下载结果不是 woff2")
    return data


class CompactPen(AbstractPen):
    """轮廓 → 紧凑字符串：坐标取 0.1px 整数并只记与上一点的差；l = 曲线上的点，q = 二次曲线控制点，连续同类省略字母，
    z 结束一条轮廓。相邻两个 q 之间隐含一个中点（TrueType 惯例），不必写出。morph.js 的 flatten 负责解码。"""

    def __init__(self) -> None:
        self.out, self.last, self.cmd = [], (0, 0), ""

    def _pt(self, cmd: str, p: tuple) -> None:
        x, y = round(p[0] * 10), round(p[1] * 10)
        dx, dy = x - self.last[0], y - self.last[1]
        if cmd == self.cmd == "l" and dx == dy == 0:
            return
        self.out.append((cmd if cmd != self.cmd else "" if dx < 0 else " ") + f"{dx}{'' if dy < 0 else ' '}{dy}")
        self.last, self.cmd = (x, y), cmd

    def moveTo(self, p): self._pt("l", p)
    def lineTo(self, p): self._pt("l", p)

    def qCurveTo(self, *pts):
        if pts[-1] is None:   # 整条轮廓都是控制点：从首尾控制点的中点起笔
            a, b = pts[-2], pts[0]
            start = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            self._pt("l", start)
            pts = (*pts[:-1], start)
        for p in pts[:-1]:
            self._pt("q", p)
        self._pt("l", pts[-1])

    def curveTo(self, *pts): sys.exit("暂不支持三次曲线（CFF）字体")
    def closePath(self): self.out.append("z"); self.cmd = ""
    def endPath(self): self.closePath()
    def addComponent(self, *_): sys.exit("未展开的组合字形")


def positions(f: TTFont, scale: float) -> list:
    """TEXT 每个字符的笔位（0.01px 整数），与浏览器排版一致：默认特性、字距调整；有 letter-spacing 时浏览器会关掉连字和上下文替换。"""
    buf = io.BytesIO()
    f.flavor = None
    f.save(buf)
    font = hb.Font(hb.Face(buf.getvalue()))
    run = hb.Buffer()
    run.add_str(TEXT)
    run.guess_segment_properties()
    hb.shape(font, run, {"liga": False, "clig": False, "calt": False})
    if [i.cluster for i in run.glyph_infos] != list(range(len(TEXT))):
        sys.exit("排版后字符与字形不是一一对应")
    xs, x = [], 0.0
    for p in run.glyph_positions:
        xs.append(round(x * 100))
        x += p.x_advance * scale + SPACING_PX
    return xs


def outlines(data: bytes, size: float, family: str) -> tuple:
    """→ (字形数据, 平均笔画粗细 px, 字体对象)。字形数据 = [每个字符的笔位…, 各不同字符的轮廓以空字符串连接…]，见 build()。
    先合并重叠轮廓，变形配对才干净。粗细 = 2 × 轮廓面积 ÷ 周长，选字体时参考。"""
    f = TTFont(io.BytesIO(data))
    if "fvar" in f:
        sys.exit(f"{family}: 子集是可变字体，轮廓与浏览器渲染的字重可能不一致，需要先实例化")
    scale = H1_PX * size / f["head"].unitsPerEm
    cmap = f.getBestCmap()
    for ch in TEXT:
        if ord(ch) not in cmap:
            sys.exit(f"{family}: 子集缺少字符 {ch!r}")
    xs = positions(f, scale)
    removeOverlaps(f)
    gs = f.getGlyphSet()
    paths = []
    for ch in dict.fromkeys(TEXT):
        pen = CompactPen()
        gs[cmap[ord(ch)]].draw(TransformPen(pen, (scale, 0, 0, -scale, 0, 0)))
        paths.append("".join(pen.out))
    area = perim = 0
    for ch in TITLE:
        a, p = AreaPen(gs), PerimeterPen(gs)
        gs[cmap[ord(ch)]].draw(a)
        gs[cmap[ord(ch)]].draw(p)
        area, perim = area + abs(a.value), perim + p.value
    return [xs, *paths], 2 * area / perim * scale, f


def build(fonts: list) -> dict:
    """fonts: [(key, family, weight, italic, size, woff2_bytes, glyphs, ttfont)] → 三个区块的内容。
    只内嵌首款字体（无 JS 时显示、有 JS 时透明地供读屏 / 选中）；其余字体只留轮廓。"""
    _, fam, wt, it, size, data, _, f = fonts[0]
    st = "italic" if it else "normal"
    hhea, em = f["hhea"], f["head"].unitsPerEm
    asc, desc = (round(v * H1_PX * size / em) for v in (hhea.ascent, -hhea.descent))
    pad = BASELINE_PX - ((1.2 * H1_PX - asc - desc) / 2 + asc)   # 让真实文字的基线也落在 BASELINE_PX
    css = "\n".join([
        f"  @font-face {{ font-family: '{fam}'; font-style: {st}; font-weight: {wt}; font-display: block;",
        f"    src: url(data:font/woff2;base64,{base64.b64encode(data).decode()}) format('woff2'); }}",
        f"  h1 {{ position: relative; height: {BOX_PX}px; padding-top: {pad:.1f}px; white-space: nowrap; }}",
        f"  h1 > span {{ font: {st} {wt} {size:g}em/{1.2 / size:.4g} '{fam}', Georgia, serif; }}",
        "  .dot { color: var(--accent); }",
        "  /* 启用 JS 后标题始终由 SVG 绘制；真实文字透明，只供读屏 / 选中 */",
        "  h1.svg-on span, h1.svg-on span::selection { color: transparent; }",
        "  .morph { position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; fill: var(--text); stroke: none; pointer-events: none; }",
        "  .dotp { fill: var(--accent); }",
    ]) + "\n"

    accent = f'<span class="dot">{ACCENT}</span>' if ACCENT else ""
    # 紧跟标题的一行脚本先把文字设为透明，免得先闪一下首款字体再换成随机字体
    html = (f"  <h1><span>{TITLE}{accent}</span></h1>\n"
            "  <script>document.querySelector('h1').classList.add('svg-on')</script>\n")

    js = (HERE / "morph.js").read_text(encoding="utf-8")
    js = rjsmin.jsmin(js)
    chars = "".join(dict.fromkeys(TEXT))
    for ph, val in {
        "__GLYPHS__": json.dumps([f[6] for f in fonts], separators=(",", ":")),
        "__TEXT__": json.dumps([chars.index(c) for c in TEXT], separators=(",", ":")),
        "__SPLIT__": str(len(TITLE)),
        "__BASE__": str(BASELINE_PX),
        "__MORPH__": str(MORPH_MS),
        "__HOLD__": str(INTERVAL_MS - MORPH_MS),
    }.items():
        if ph not in js:
            sys.exit(f"morph.js 中缺少占位符 {ph}")
        js = js.replace(ph, val)
    return {"css": css, "html": html, "js": f"<script>\n{js}\n</script>\n"}


def splice(page: str, blocks: dict) -> str:
    for name, content in blocks.items():
        # 两处 ^ 不能省：字形数据单行上百 KB，不锚定行首会逐字符回溯，耗时按行长平方增长
        pat = re.compile(rf"(^[^\n]*title-morph:{name}:begin[^\n]*\n).*?(^[^\n]*title-morph:{name}:end)", re.S | re.M)
        if len(pat.findall(page)) != 1:
            sys.exit(f"页面中未找到唯一的 title-morph:{name}:begin / end 标记")
        page = pat.sub(lambda m: m.group(1) + content + m.group(2), page)
    return page


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("page", nargs="?", default="www/index.html")
    ap.add_argument("--dry-run", action="store_true", help="只下载、提取并打印统计，不写文件")
    args = ap.parse_args()
    if INTERVAL_MS <= MORPH_MS:
        sys.exit("INTERVAL_MS 必须大于 MORPH_MS")
    if len(FONTS) < 2:
        sys.exit("FONTS 至少要有 2 款")

    fonts = []
    with ThreadPoolExecutor(6) as pool:
        subsets = list(pool.map(lambda f: fetch_subset(*f[1:4]), FONTS))
    for (key, fam, wt, it, size), data in zip(FONTS, subsets):
        glyphs, stem, ttf = outlines(data, size, fam)
        fonts.append((key, fam, wt, it, size, data, glyphs, ttf))
        paths = "".join(glyphs[1:])
        print(f"  {key:10} 粗细 {stem:.2f}px  数据 {len(paths):5,} 字符  轮廓 {paths.count('z')} 条")

    blocks = build(fonts)
    page_path = pathlib.Path(args.page)
    page = page_path.read_text(encoding="utf-8")
    new = splice(page, blocks)
    print(f"{page_path}: {len(page.encode()):,} → {len(new.encode()):,} bytes")
    if args.dry_run:
        print("(dry-run，未写入)")
    elif new == page:
        print("无变化")
    else:
        page_path.write_text(new, encoding="utf-8")
        print("已写入")


if __name__ == "__main__":
    main()
