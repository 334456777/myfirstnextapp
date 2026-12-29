import FOOTER from "../../../share/Nginx-Fancyindex/footer.html?raw";
import HEADER from "../../../share/Nginx-Fancyindex/header.html?raw";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const HIDDEN = "Nginx-Fancyindex/";

const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function formatSize(n) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${i === 0 ? n : n.toFixed(1)} ${units[i]}`;
}

/** 与 fancyindex 相同的格式（页面脚本按它解析排序），时间按东京时间 */
export function formatDate(date) {
  const d = new Date(date.getTime() + 9 * 3600_000);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${MONTHS[d.getUTCMonth()]}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

const row = (href, name, size, date) =>
  `<tr><td class="link"><a href="${escapeHtml(href)}" title="${escapeHtml(name)}">${escapeHtml(name)}</a></td>` +
  `<td class="size">${size}</td><td class="date">${date}</td></tr>`;

/** 列出 prefix（空串或以 / 结尾）下的一层；目录不存在返回 null */
export async function listDirectory(bucket, prefix) {
  const dirs = new Set();
  const files = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix, delimiter: "/", cursor, include: ["customMetadata"] });
    for (const p of page.delimitedPrefixes) dirs.add(p.slice(prefix.length));
    for (const o of page.objects) {
      const name = o.key.slice(prefix.length);
      if (name) files.push({ name, size: o.size, date: o.customMetadata?.mtime ? new Date(o.customMetadata.mtime) : o.uploaded });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (prefix === "") dirs.delete(HIDDEN);
  if (prefix !== "" && dirs.size === 0 && files.length === 0) return null;
  return { dirs: [...dirs].sort(), files: files.sort((a, b) => a.name.localeCompare(b.name)) };
}

export function renderDirectory(prefix, { dirs, files }) {
  const rows = [];
  if (prefix !== "") rows.push(row("../", "Parent directory/", "-", "-"));
  for (const d of dirs) rows.push(row(encodeURIComponent(d.slice(0, -1)) + "/", d, "-", "-"));
  for (const f of files) rows.push(row(encodeURIComponent(f.name), f.name, formatSize(f.size), formatDate(f.date)));
  return (
    HEADER +
    `<table id="list"><thead><tr><th>File Name</th><th>File Size</th><th>Date</th></tr></thead>\n<tbody>` +
    rows.join("\n") +
    `</tbody></table>\n` +
    FOOTER
  );
}
