#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["fonttools>=4.40", "brotli", "skia-pathops"]
# ///
"""主页标题字体变幻 —— 生成 www/index.html 里三个标记区块。

离线生成工具，不参与部署：nginx 只提供 www/index.html，本脚本只是把生成结果写进去。
页面仍是单文件、无外部资源；字体与字形数据全部内嵌。

做什么：
  1. 从 Google Fonts css2 API 按 `text=` 取每款字体**只含标题字符**的子集 woff2
  2. 合并重叠轮廓后提取每个字符的字形轮廓（SVG path，px 单位），供变形插值
  3. 替换 index.html 中的标记区块：
       /* title-morph:css:begin … */ … /* title-morph:css:end */      @font-face + 样式
       <!-- title-morph:html:begin … --> … <!-- title-morph:html:end -->  <h1> 各字体层
       <!-- title-morph:js:begin … -->   … <!-- title-morph:js:end -->    变形脚本（morph.js + 字形数据）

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

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.removeOverlaps import removeOverlaps

# ───────────────────────── 配置 ─────────────────────────
TITLE = "yusteven"   # 标题正文
ACCENT = "."         # 末尾强调色部分（.dot，terracotta）；可为空
H1_PX = 32           # 与页面 h1 字号一致
INTERVAL_MS = 2500   # 换字体间隔
MORPH_MS = 1000      # 其中变形耗时
AVOID_RECENT = 2     # 下一款不与最近 N 款重复（含当前）：1 = 仅相邻不重复，2 = 隔一个也不重复（禁止 3-4-3）
FONTS = [
    # (key, Google Fonts 家族名, 字重, 斜体, 视觉大小校正 em) —— 有 JS 时每次打开随机一款；第一款是无 JS 时显示的字体
    ("serif",     "Source Serif 4",     600, False, 1.00),
    ("playfair",  "Playfair Display",   700, True,  1.00),
    ("grotesk",   "Space Grotesk",      600, False, 1.00),
    ("mono",      "JetBrains Mono",     600, False, 1.00),
    ("caveat",    "Caveat",             600, False, 1.22),
    ("unbounded", "Unbounded",          300, False, 0.84),
    ("pixel",     "Pixelify Sans",      500, False, 1.00),
    ("fraktur",   "UnifrakturMaguntia", 400, False, 1.10),
    ("didone",    "Bodoni Moda",        500, False, 1.00),
    ("brush",     "Satisfy",            400, False, 1.10),
    ("condensed", "Oswald",             400, False, 0.92),
    ("scifi",     "Orbitron",           400, False, 0.90),
    ("slab",      "Roboto Slab",        400, False, 1.00),
    ("retro",     "Comfortaa",          500, False, 0.95),
    ("typewriter", "Courier Prime",     400, False, 1.00),
    ("rounded",   "Fredoka",            400, False, 1.00),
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


def num(x: float) -> str:
    s = f"{x:.1f}".rstrip("0").rstrip(".")
    return "0" if s in ("", "-0") else s


def outlines(data: bytes, size: float, family: str) -> dict:
    """每个字符的轮廓：px 单位、y 向下、原点为基线上的笔位；先合并重叠轮廓，变形配对才干净。"""
    f = TTFont(io.BytesIO(data))
    if "fvar" in f:
        sys.exit(f"{family}: 子集是可变字体，轮廓与浏览器渲染的字重可能不一致，需要先实例化")
    removeOverlaps(f)
    scale = H1_PX * size / f["head"].unitsPerEm
    cmap, gs = f.getBestCmap(), f.getGlyphSet()
    out = {}
    for ch in dict.fromkeys(TEXT):
        if ord(ch) not in cmap:
            sys.exit(f"{family}: 子集缺少字符 {ch!r}")
        pen = SVGPathPen(gs, ntos=num)
        gs[cmap[ord(ch)]].draw(TransformPen(pen, (scale, 0, 0, -scale, 0, 0)))
        out[ch] = pen.getCommands()
    return out


def build(fonts: list) -> dict:
    """fonts: [(key, family, weight, italic, size, woff2_bytes, glyphs)] → 三个区块的内容。"""
    faces, layers = [], []
    for key, fam, wt, it, size, data, _ in fonts:
        st = "italic" if it else "normal"
        faces.append(f"  @font-face {{ font-family: '{fam}'; font-style: {st}; font-weight: {wt}; font-display: block;\n"
                     f"    src: url(data:font/woff2;base64,{base64.b64encode(data).decode()}) format('woff2'); }}")
        size_css = "" if size == 1 else f" font-size: {size:g}em;"
        layers.append(f"  .f-{key} {{ font-family: '{fam}'; font-weight: {wt}; font-style: {st};{size_css} }}")
    css = "\n".join(faces + [
        "  h1 { position: relative; display: grid; justify-items: start; align-items: baseline; }",
        "  h1 > span { grid-area: 1 / 1; white-space: nowrap; opacity: 0; }",
        "  h1 > span:first-child { opacity: 1; }",
        "  h1 > span[aria-hidden] { user-select: none; -webkit-user-select: none; }",
        *layers,
        "  .dot { color: var(--accent); }",
        "  h1 > svg.morph {",
        "    display: none; position: absolute; left: 0; top: 0; width: 100%; height: 100%;",
        "    overflow: visible; fill: var(--text); stroke: none; pointer-events: none;",
        "  }",
        "  /* 启用 JS 后标题始终由 SVG 绘制（静止与变形同一引擎，衔接连续）；文字层透明，仅占位 / 读屏（全选时也不显形） */",
        "  h1.svg-on > svg.morph { display: block; }",
        "  h1.svg-on > span, h1.svg-on .dot, h1.svg-on > span::selection, h1.svg-on .dot::selection { color: transparent; }",
        "  h1 > svg.morph .dotp { fill: var(--accent); }",
    ]) + "\n"

    accent = f'<span class="dot">{ACCENT}</span>' if ACCENT else ""
    hidden = ' aria-hidden="true"'  # 只有第一层给读屏软件，其余层纯装饰
    spans = [f'<span class="f-{key}"{"" if i == 0 else hidden}>{TITLE}{accent}</span>'
             for i, (key, *_r) in enumerate(fonts)]
    html = "  <h1>\n    " + "\n    ".join(spans) + "\n  </h1>\n"

    js = (HERE / "morph.js").read_text(encoding="utf-8")
    for ph, val in {
        "__GLYPHS__": json.dumps({f[0]: f[6] for f in fonts}, ensure_ascii=False, separators=(",", ":")),
        "__KEYS__": json.dumps([f[0] for f in fonts]),
        "__SPLIT__": str(len(TITLE)),
        "__MORPH__": str(MORPH_MS),
        "__HOLD__": str(INTERVAL_MS - MORPH_MS),
        "__INTERVAL_S__": f"{INTERVAL_MS / 1000:g}",
        "__AVOID__": str(AVOID_RECENT),
    }.items():
        if ph not in js:
            sys.exit(f"morph.js 中缺少占位符 {ph}")
        js = js.replace(ph, val)
    return {"css": css, "html": html, "js": f"<script>\n{js}</script>\n"}


def splice(page: str, blocks: dict) -> str:
    for name, content in blocks.items():
        pat = re.compile(rf"([^\n]*title-morph:{name}:begin[^\n]*\n).*?([^\n]*title-morph:{name}:end)", re.S)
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
    if not 1 <= AVOID_RECENT < len(FONTS):
        sys.exit("AVOID_RECENT 必须在 1 到 字体数-1 之间")

    fonts = []
    for key, fam, wt, it, size in FONTS:
        data = fetch_subset(fam, wt, it)
        glyphs = outlines(data, size, fam)
        fonts.append((key, fam, wt, it, size, data, glyphs))
        contours = " ".join(f"{c}:{d.count('M')}" for c, d in glyphs.items())
        print(f"  {key:10} woff2 {len(data):5,} B  轮廓 {sum(map(len, glyphs.values())):5,} 字符  {contours}")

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
