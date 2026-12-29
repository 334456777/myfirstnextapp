// 月份元数据（en-US 标签）。Workers 的本地时区是 UTC，所以固定按东京时间算「本月」
const TZ_OFFSET_MS = 9 * 60 * 60 * 1000; // JST，没有夏令时

export function getPeriod(now = new Date()) {
  const jst = new Date(now.getTime() + TZ_OFFSET_MS);
  const y = jst.getUTCFullYear();
  const m = jst.getUTCMonth();
  const first = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(y, m + 1, 0));
  const fullDate = (d) =>
    d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  return {
    start: fullDate(first),
    end: fullDate(last),
    days: last.getUTCDate(),
    monthLabel: first
      .toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
      .toUpperCase(),
  };
}
