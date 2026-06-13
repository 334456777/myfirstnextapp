// lib/logParse.ts
// 客户端安全的日志解析器（无 server-only）。
// 把 urls.log / critical_errors.log 的文本解析成「检查周期」结构，
// 供 LogViewer 的时间线视图渲染。容错性强：单行失败不影响整体。

export type LogLineType =
  | 'check-start'
  | 'result'
  | 'stars'
  | 'next-check'
  | 'interval'
  | 'signal'
  | 'gist'
  | 'info';

export interface SubResult {
  label: string;
  found: boolean;
}

export interface LogLine {
  time: string;
  type: LogLineType;
  message?: string;
  foundNew?: boolean;
  subResults?: SubResult[];
  prevCount?: number;
  newCount?: number;
  starCount?: number;
  count?: number;
  target?: string;
}

export interface LogCycle {
  date: string;
  startTime: string;
  foundNew: boolean;
  starCount: number;
  nextCheck: string | null;
  interval: string | null;
  isSystem: boolean;
  isError?: boolean;
  lines: LogLine[];
}

/**
 * 把原始日志文本解析为检查周期数组（最新在前）。
 * - 「检查开始」开启一个新周期
 * - 「收到信号 / 清理并退出」开启一个系统事件伪周期（虚线节点）
 * - 「预检查完成 - 预测检查: X 快速检查: Y」解析为 result（含子结果）
 * - 纯星号行解析为 stars：空格前=此前已检测，空格后=本次新发现
 * - 「已将 N 个URL写入 ...」解析为 gist
 * - 「轮询间隔 / 下次检查」解析为对应类型
 * - 无法识别但带时间戳的行回落为 info
 */
export function parseUrlsLog(raw: string): LogCycle[] {
  const out: LogCycle[] = [];
  if (!raw) return out;

  const lines = String(raw).split(/\r?\n/);
  const lineRe = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s*-\s*([A-Za-z]+)\s*-\s*(.*)$/;
  const isStarsOnly = (s: string) => /\*/.test(s) && /^[*\s]+$/.test(s);
  const countStars = (s: string) => (s.match(/\*/g) || []).length;

  // open 返回新建的周期并入栈；调用方用 `cur = open(...)` 直接赋值，
  // 让 TypeScript 的控制流分析能正确识别 cur 的类型。
  const open = (date: string, time: string, system = false): LogCycle => {
    const cyc: LogCycle = {
      date,
      startTime: time,
      foundNew: false,
      starCount: 0,
      nextCheck: null,
      interval: null,
      isSystem: system,
      lines: [],
    };
    if (!system) cyc.lines.push({ time, type: 'check-start', message: '检查开始' });
    out.push(cyc);
    return cyc;
  };

  let cur: LogCycle | null = null;

  for (const lineRaw of lines) {
    if (!lineRaw || !lineRaw.trim()) continue;
    const m = lineRaw.match(lineRe);
    if (!m) {
      // 注释行 / 表头 / 异常行——附到当前周期，避免丢失，但不报错
      if (cur && !/^#/.test(lineRaw.trim())) {
        cur.lines.push({ time: '', type: 'info', message: lineRaw.trim() });
      }
      continue;
    }
    const date = m[1];
    const time = m[2];
    const level = m[3].toUpperCase();
    const msg = m[4].replace(/<--\s*$/, '').trim();
    if (!msg) continue;

    try {
      if (/^检查开始/.test(msg)) {
        cur = open(date, time);
        continue;
      }
      if (/收到信号|清理并退出/.test(msg)) {
        cur = open(date, time, true);
        cur.lines.push({ time, type: 'signal', message: msg });
        continue;
      }
      // 错误日志：ERROR / CRITICAL / WARNING 等级别且没有「检查开始」节奏时，
      // 每条作为一个独立的系统事件节点，便于错误列表呈现。
      if (!cur && (level === 'ERROR' || level === 'CRITICAL' || level === 'WARNING')) {
        cur = open(date, time, true);
        cur.isError = true;
        cur.lines.push({ time, type: 'signal', message: msg });
        continue;
      }
      if (!cur) cur = open(date, time, true);

      const rm = msg.match(/预检查完成[\s\-]*预测检查\s*[:：]\s*(\S+)\s+快速检查\s*[:：]\s*(\S+)/);
      if (rm) {
        const predFound = /发现/.test(rm[1]);
        const fastFound = /发现/.test(rm[2]);
        if (predFound || fastFound) cur.foundNew = true;
        cur.lines.push({
          time,
          type: 'result',
          foundNew: predFound || fastFound,
          subResults: [
            { label: '预测', found: predFound },
            { label: '快速', found: fastFound },
          ],
        });
        continue;
      }
      if (isStarsOnly(msg)) {
        // 空格前 = 上次已检测; 空格后 = 本次新发现; 无空格 = 全部本次新发现。
        const groups = msg.trim().split(/\s+/).filter(Boolean);
        let prevCount = 0;
        let newCount = 0;
        if (groups.length <= 1) {
          newCount = countStars(msg);
        } else {
          for (let gi = 0; gi < groups.length - 1; gi++) prevCount += groups[gi].length;
          newCount = groups[groups.length - 1].length;
        }
        cur.starCount += newCount;
        if (newCount > 0) cur.foundNew = true;
        cur.lines.push({ time, type: 'stars', prevCount, newCount });
        continue;
      }
      const gm = msg.match(/已将\s*(\d+)\s*个URL写入\s*(.+)/);
      if (gm) {
        cur.lines.push({ time, type: 'gist', count: +gm[1], target: gm[2].trim(), message: msg });
        continue;
      }
      const im = msg.match(/(?:WGMM调频\s*-?\s*)?轮询间隔\s*[:：]\s*(.+)$/);
      if (im) {
        const interval = im[1].trim();
        cur.interval = interval;
        cur.lines.push({ time, type: 'interval', message: '轮询间隔: ' + interval });
        continue;
      }
      const nm = msg.match(/下次检查\s*[:：]\s*(.+)$/);
      if (nm) {
        const next = nm[1].trim();
        cur.nextCheck = next;
        cur.lines.push({ time, type: 'next-check', message: '下次: ' + next });
        continue;
      }
      // 其它级别（ERROR/WARNING）当作 signal，普通信息当 info
      const fallbackType: LogLineType =
        level === 'ERROR' || level === 'CRITICAL' || level === 'WARNING' ? 'signal' : 'info';
      cur.lines.push({ time, type: fallbackType, message: msg });
    } catch {
      if (cur) cur.lines.push({ time, type: 'info', message: msg });
    }
  }

  out.reverse(); // 最新在前
  return out;
}
