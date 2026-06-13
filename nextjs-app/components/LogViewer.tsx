'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseUrlsLog, type LogCycle, type LogLine } from '@/lib/logParse';
import { useNow } from '@/lib/useNow';
import { IconRefresh } from './Icons';

// ===== 工具 =====
function formatElapsed(ms: number): string {
  if (ms < 0) return '已过期';
  const min = Math.floor(ms / 60000);
  const h = Math.floor(min / 60);
  const d = Math.floor(h / 24);
  if (d > 0) return `${d}天${h % 24}小时`;
  if (h > 0) return `${h}小时${min % 60}分`;
  return `${Math.max(min, 1)}分钟`;
}

function parseNextCheck(next: string | null): Date | null {
  if (!next) return null;
  const m = next.match(/(\d{4})年(\d{2})月(\d{2})日.*?(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
}

// ===== 进度摘要：最后检查 → 进度条 → 下次检查 =====
function ProgressSummary({ cycles }: { cycles: LogCycle[] }) {
  const liveNow = useNow(30000);

  const latest = cycles.find((c) => !c.isSystem) || cycles[0];
  if (!latest) return null;

  const [y, mo, d] = latest.date.split('-').map(Number);
  const [hh, mm, ss] = latest.startTime.split(':').map(Number);
  const lastDate = new Date(y, mo - 1, d, hh, mm, ss);
  const nextDate = parseNextCheck(latest.nextCheck);

  // 首帧 liveNow 为 null（占位）；挂载后用真实时间
  const now = liveNow ? liveNow.getTime() : lastDate.getTime();
  const elapsed = formatElapsed(now - lastDate.getTime());
  const remaining = nextDate ? formatElapsed(nextDate.getTime() - now) : '';
  const progress = nextDate
    ? Math.min(
        Math.max((now - lastDate.getTime()) / (nextDate.getTime() - lastDate.getTime()), 0),
        1
      )
    : 0;

  const fmt = (dt: Date) => {
    const M = String(dt.getMonth() + 1).padStart(2, '0');
    const D = String(dt.getDate()).padStart(2, '0');
    const H = String(dt.getHours()).padStart(2, '0');
    const Mn = String(dt.getMinutes()).padStart(2, '0');
    return `${M}/${D} ${H}:${Mn}`;
  };

  return (
    <div className="log-summary">
      <div className="log-time-block">
        <div className="log-time-label">最后检查</div>
        <div className="log-time-value">{fmt(lastDate)}</div>
      </div>
      <div className="log-progress">
        <div className="log-progress-bar">
          <div className="log-progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
        <div className="log-progress-labels">
          <span>已过 {elapsed}</span>
          <span>剩余 {remaining}</span>
        </div>
      </div>
      <div className="log-time-block right">
        <div className="log-time-label">下次检查</div>
        <div className="log-time-value">{nextDate ? fmt(nextDate) : '—'}</div>
      </div>
    </div>
  );
}

// ===== 近期检查圆点（悬停弹出该周期摘要）=====
function RecentDots({ cycles }: { cycles: LogCycle[] }) {
  const COUNT = 20;
  const recent = cycles.filter((c) => !c.isSystem).slice(0, COUNT);
  if (!recent.length) return null;

  return (
    <div className="log-recent">
      {recent.map((c, i) => {
        const status = c.foundNew
          ? c.starCount
            ? `新增 ${c.starCount} 项`
            : '发现新内容'
          : '无新内容';
        return (
          <span className="log-dot-wrap" key={i}>
            <span className={`log-dot ${c.foundNew ? 'found' : ''}`} />
            <div className="log-dot-pop" role="tooltip">
              <div className="log-dot-pop-head">
                <span>
                  {c.date} {c.startTime.slice(0, 5)}
                </span>
                <span className={`log-dot-pop-tag ${c.foundNew ? 'found' : 'none'}`}>{status}</span>
              </div>
              {c.lines.slice(0, 3).map((l, j) => {
                let msg = l.message || '';
                if (l.type === 'result')
                  msg = l.foundNew ? '预检查完成 · 发现新内容' : '预检查完成 · 无新内容';
                else if (l.type === 'stars') msg = `新增 ${l.newCount || l.starCount || 0} 项内容`;
                return (
                  <div key={j} className="log-dot-pop-line">
                    <span className="t">{l.time}</span>
                    <span className="m">{msg}</span>
                  </div>
                );
              })}
            </div>
          </span>
        );
      })}
    </div>
  );
}

// ===== 单条日志行 =====
function LogEntry({ line }: { line: LogLine }) {
  let icon = '·';
  let iconCls = '';
  switch (line.type) {
    case 'result':
      icon = line.foundNew ? '✓' : '—';
      iconCls = line.foundNew ? 'ok' : '';
      break;
    case 'stars':
      icon = '★';
      iconCls = 'ok';
      break;
    case 'next-check':
      icon = '▸';
      iconCls = 'info';
      break;
    case 'interval':
      icon = '↻';
      break;
    case 'signal':
      icon = '⚠';
      iconCls = 'warn';
      break;
    case 'gist':
      icon = '↑';
      iconCls = 'ok';
      break;
    default:
      icon = '·';
  }

  if (line.type === 'result' && line.subResults) {
    return (
      <div className="log-entry">
        <span className="log-entry-time">{line.time}</span>
        <span className={`log-entry-icon ${iconCls}`}>{icon}</span>
        <div>
          <div>预检查完成</div>
          <div className="log-sub-results">
            {line.subResults.map((s, i) => (
              <span key={i} className={s.found ? 'sub-found' : 'sub-none'}>
                {s.label}: {s.found ? '发现新内容' : '无新内容'}
              </span>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (line.type === 'stars') {
    const prev = line.prevCount || 0;
    const next = line.newCount || line.starCount || 0;
    return (
      <div className="log-entry">
        <span className="log-entry-time">{line.time}</span>
        <span className={`log-entry-icon ${iconCls}`}>{icon}</span>
        <span className="stars-track">
          {prev > 0 && (
            <span className="stars-prev" title={`此前已检测到 ${prev} 项`}>
              {Array.from({ length: prev }, (_, i) => (
                <span key={i} className="stars-dot stars-dot-prev" />
              ))}
            </span>
          )}
          {prev > 0 && next > 0 && <span className="stars-gap" aria-hidden="true" />}
          {next > 0 && (
            <span className="stars-new" title={`本次新发现 ${next} 项`}>
              {Array.from({ length: next }, (_, i) => (
                <span key={i} className="stars-dot stars-dot-new" />
              ))}
            </span>
          )}
        </span>
      </div>
    );
  }

  if (line.type === 'check-start') return null;

  return (
    <div className="log-entry">
      <span className="log-entry-time">{line.time}</span>
      <span className={`log-entry-icon ${iconCls}`}>{icon}</span>
      <span>{line.message?.replace(/^下次检查:\s*/, '下次: ')}</span>
    </div>
  );
}

// ===== 时间线视图（按日期分组）=====
function TimelineView({ cycles }: { cycles: LogCycle[] }) {
  const byDate = useMemo(() => {
    const map: [string, LogCycle[]][] = [];
    let cur = '';
    for (const c of cycles) {
      if (c.date !== cur) {
        cur = c.date;
        map.push([c.date, [c]]);
      } else {
        map[map.length - 1][1].push(c);
      }
    }
    return map;
  }, [cycles]);

  const fmtDate = (d: string) => {
    const dt = new Date(d);
    if (Number.isNaN(dt.getTime())) return d;
    return dt.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
  };

  return (
    <div className="log-timeline">
      {byDate.map(([date, group]) => (
        <Fragment key={date}>
          <div className="log-date">{fmtDate(date)}</div>
          {group.map((cycle, ci) => {
            const sys = cycle.isSystem;
            const badgeText = sys
              ? cycle.isError
                ? '错误'
                : '系统事件'
              : cycle.foundNew
                ? cycle.starCount
                  ? `新增 ${cycle.starCount} 项`
                  : '发现新内容'
                : '无新内容';
            const badgeCls = sys ? 'sys' : cycle.foundNew ? 'found' : 'none';
            return (
              <div
                key={ci}
                className={`log-node ${cycle.foundNew ? 'found' : ''} ${sys ? 'sys' : ''}`}
              >
                <div className="log-node-head">
                  <span className="log-node-time">{cycle.startTime.slice(0, 5)}</span>
                  <span className={`log-badge ${badgeCls}`}>{badgeText}</span>
                </div>
                <div className="log-entries">
                  {cycle.lines.map((line, i) => (
                    <LogEntry key={i} line={line} />
                  ))}
                </div>
              </div>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}

// ===== 原始日志视图（语法高亮）=====
function RawView({ raw }: { raw: string }) {
  const lines = raw.split('\n');
  return (
    <div className="log-raw">
      {lines.map((ln, i) => {
        if (ln.startsWith('#')) {
          return (
            <div key={i} style={{ color: 'var(--ink-3)' }}>
              {ln}
            </div>
          );
        }
        const m = ln.match(/^(\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}:\d{2})\s-\s(\w+)\s-\s(.*)$/);
        if (!m) {
          return <div key={i}>{ln}</div>;
        }
        const [, ts, lvl, msg] = m;
        const lvlLower = lvl.toLowerCase();
        const lvlCls = `lvl-${
          lvlLower === 'error' || lvlLower === 'critical'
            ? 'err'
            : lvlLower === 'warning'
              ? 'warn'
              : lvlLower
        }`;
        // 把连续星号替换为居中的项目符号，使整排标记落在同一视觉基线上
        const hl = msg
          .replace(/(发现新内容)/g, '§§$1§§')
          .split('§§')
          .map((part, j) =>
            part === '发现新内容' ? (
              <span key={j} className="found">
                {part}
              </span>
            ) : (
              part.split(/(\*+)/g).map((seg, k) =>
                /^\*+$/.test(seg) ? (
                  <span key={`s${j}-${k}`} className="stars">
                    {'•'.repeat(seg.length)}
                  </span>
                ) : (
                  <Fragment key={`t${j}-${k}`}>{seg}</Fragment>
                )
              )
            )
          );
        return (
          <div key={i}>
            <span className="ts">{ts}</span>
            <span> - </span>
            <span className={lvlCls}>{lvl}</span>
            <span> - </span>
            <span>{hl}</span>
          </div>
        );
      })}
    </div>
  );
}

// ===== 主组件 =====
interface LogViewerProps {
  dataUrl: string;
  isError?: boolean;
}

export default function LogViewer({ dataUrl, isError = false }: LogViewerProps) {
  const [view, setView] = useState<'narrative' | 'raw'>('narrative');
  const [raw, setRaw] = useState('');
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>('loading');
  const [refreshKey, setRefreshKey] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    // 刷新时保持旧内容（stale-while-revalidate），首屏由初始 'loading' 态呈现
    fetch(dataUrl, { signal: controller.signal, cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((text) => {
        if (controller.signal.aborted) return;
        setRaw(text.replace(/^\s+|\s+$/g, ''));
        setStatus('ok');
      })
      .catch((err) => {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError'))
          return;
        setRaw('');
        setStatus('error');
      });
    return () => controller.abort();
  }, [dataUrl, refreshKey]);

  const cycles = useMemo(() => parseUrlsLog(raw), [raw]);
  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  return (
    <div>
      <div className="log-toolbar">
        <button
          className={`btn ${view === 'narrative' ? 'active' : ''}`}
          onClick={() => setView('narrative')}
        >
          时间线
        </button>
        <button className={`btn ${view === 'raw' ? 'active' : ''}`} onClick={() => setView('raw')}>
          原始日志
        </button>
        <span className="spacer" />
        <button className="btn" onClick={refresh} disabled={status === 'loading'}>
          <IconRefresh />
          刷新
        </button>
      </div>

      {status === 'loading' && (
        <div className="log-state">
          <span className="spin" />
          正在加载日志…
        </div>
      )}

      {status === 'error' && (
        <div className="log-state err">未能加载日志文件（{dataUrl.replace(/^.*[/=]/, '')}）</div>
      )}

      {status === 'ok' && cycles.length === 0 && <div className="log-state">暂无日志内容</div>}

      {status === 'ok' &&
        cycles.length > 0 &&
        (view === 'narrative' ? (
          <>
            {!isError && <ProgressSummary cycles={cycles} />}
            {!isError && <RecentDots cycles={cycles} />}
            <TimelineView cycles={cycles} />
          </>
        ) : (
          <RawView raw={raw} />
        ))}
    </div>
  );
}
