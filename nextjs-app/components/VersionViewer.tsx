'use client';

/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconChevUp, IconChevDown } from './Icons';
import Lightbox from './Lightbox';

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'https://www.yusteven.com';

interface VersionData {
  versionId: string;
  lastModified: string;
}

const SOSRFF_KEYS: { key: string; label: string; tag: string }[] = [
  { key: 'shm.jpg', label: '舒曼共振', tag: 'SHM' },
  { key: 'srf.jpg', label: '共振频率 (Hz)', tag: 'SRF' },
  { key: 'sra.jpg', label: '共振幅度', tag: 'SRA' },
  { key: 'srq.jpg', label: '品质因数', tag: 'SRQ' },
];

const REFERENCE_KEY = 'shm.jpg';

// ===== 单图面板：后台预加载 + crossfade =====
interface PanelProps {
  imageKey: string;
  label: string;
  tag: string;
  targetVersionId: string;
  isUnavailable: boolean;
  onVersionsLoaded: (key: string, versions: VersionData[]) => void;
  onZoom: (url: string) => void;
}

function SingleImagePanel({
  imageKey,
  label,
  tag,
  targetVersionId,
  isUnavailable,
  onVersionsLoaded,
  onZoom,
}: PanelProps) {
  const [currentUrl, setCurrentUrl] = useState('');
  const [previousUrl, setPreviousUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const preloadRef = useRef<HTMLImageElement | null>(null);
  const displayedRef = useRef('');

  const fetchAndShow = useCallback(
    (verId: string) => {
      if (!verId) return;
      abortRef.current?.abort();
      if (preloadRef.current) {
        preloadRef.current.onload = null;
        preloadRef.current.onerror = null;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      setError('');
      setLoading(true);

      const params = new URLSearchParams({ key: imageKey });
      if (verId !== 'latest') params.append('versionId', verId);

      fetch(`${BACKEND_URL}/api/image?${params.toString()}`, { signal: controller.signal })
        .then((res) => res.json())
        .then((result) => {
          if (controller.signal.aborted) return;
          if (!result.success) throw new Error(result.error || 'API failed');

          if (result.data.versions) {
            const history = result.data.versions.filter((v: VersionData) => v.versionId !== 'latest');
            const latest: VersionData = {
              versionId: 'latest',
              lastModified: result.data.lastModified || new Date().toISOString(),
            };
            onVersionsLoaded(imageKey, [latest, ...history]);
          }

          const url: string = result.data.imageUrl;
          const img = new Image();
          preloadRef.current = img;
          img.onload = () => {
            if (controller.signal.aborted) return;
            setPreviousUrl(currentUrl);
            setCurrentUrl(url);
            displayedRef.current = targetVersionId;
            setLoading(false);
          };
          img.onerror = () => {
            if (controller.signal.aborted) return;
            setError('图片加载失败');
            setLoading(false);
          };
          img.src = url;
        })
        .catch((err) => {
          if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError'))
            return;
          const msg = err instanceof Error ? err.message : '';
          setError(msg.includes('not found') ? '版本不存在' : '加载失败');
          setLoading(false);
        });
    },
    [imageKey, onVersionsLoaded, currentUrl, targetVersionId]
  );

  useEffect(() => {
    // 不可用版本：直接在渲染期呈现占位，无需在 effect 中改 state。
    if (!isUnavailable && targetVersionId && targetVersionId !== displayedRef.current) {
      fetchAndShow(targetVersionId);
    }
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetVersionId, isUnavailable]);

  return (
    <div className="version-panel">
      <div className="version-panel-head">
        <div className="version-panel-title">{label}</div>
        <div className="version-panel-tag">
          {loading && <span className="spin" />}
          {error ? <span style={{ color: 'var(--err)' }}>{error}</span> : tag}
        </div>
      </div>
      <div
        className={`version-image-wrap ${isUnavailable ? 'sparse' : ''}`}
        onClick={() => currentUrl && !isUnavailable && onZoom(currentUrl)}
      >
        {!isUnavailable && previousUrl && (
          <img src={previousUrl} alt="" className="version-img old" />
        )}
        {!isUnavailable && currentUrl && !error && (
          <img
            key={currentUrl}
            src={currentUrl}
            alt={label}
            className="version-img cur"
            onAnimationEnd={() => setPreviousUrl('')}
          />
        )}
        {isUnavailable && <div className="version-unavail">暂无历史数据</div>}
        {!isUnavailable && loading && !currentUrl && (
          <div className="version-loading">
            <span className="spin lg" />
          </div>
        )}
        {!isUnavailable && error && (
          <div className="version-retry">
            <button className="btn" onClick={() => fetchAndShow(targetVersionId)}>
              点击重试
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ===== 主组件 =====
export default function VersionViewer() {
  const [versionRegistry, setVersionRegistry] = useState<Record<string, VersionData[]>>({});
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const handleVersionsLoaded = useCallback((key: string, versions: VersionData[]) => {
    setVersionRegistry((prev) => {
      const existing = prev[key];
      if (
        existing &&
        existing.length === versions.length &&
        existing.every((v, i) => v.versionId === versions[i].versionId)
      ) {
        return prev;
      }
      return { ...prev, [key]: versions };
    });
  }, []);

  const reference = versionRegistry[REFERENCE_KEY] || [];

  const formatDate = (s: string, isLatest: boolean) => {
    try {
      const d = new Date(s);
      if (isLatest)
        return d.toLocaleString('zh-CN', {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });
      const yr = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, '0');
      const da = String(d.getDate()).padStart(2, '0');
      return `${yr}/${mo}/${da}`;
    } catch {
      return s;
    }
  };

  const label = (i: number) => {
    if (i === 0) return '当前最新';
    if (i === reference.length - 1) return '最早版本';
    return '历史版本';
  };

  const total = reference.length;

  return (
    <div>
      <div className="version-bar">
        <button
          className="btn btn-nav"
          onClick={() => setSelectedIndex((i) => Math.max(0, i - 1))}
          disabled={selectedIndex === 0 || !total}
          title="更新的版本"
          aria-label="Newer version"
        >
          <IconChevUp />
        </button>
        <select
          className="version-select"
          value={selectedIndex}
          onChange={(e) => setSelectedIndex(+e.target.value)}
          disabled={!total}
          aria-label="选择版本"
        >
          {!total && <option>加载版本列表中…</option>}
          {reference.map((v, i) => (
            <option key={`${v.versionId}-${i}`} value={i}>
              {label(i)} · {formatDate(v.lastModified, i === 0)}
            </option>
          ))}
        </select>
        <button
          className="btn btn-nav"
          onClick={() => setSelectedIndex((i) => Math.min(total - 1, i + 1))}
          disabled={selectedIndex >= total - 1 || !total}
          title="更旧的版本"
          aria-label="Older version"
        >
          <IconChevDown />
        </button>
        <span className="version-meta">
          {total ? selectedIndex + 1 : 0} / {total}
        </span>
      </div>

      <div className="version-grid">
        {SOSRFF_KEYS.map((k) => {
          const myVersions = versionRegistry[k.key];
          const target = myVersions?.[selectedIndex];
          const isUnavailable = selectedIndex > 0 && !!myVersions && !target;
          const targetVersionId = target?.versionId || (selectedIndex === 0 ? 'latest' : '');
          return (
            <SingleImagePanel
              key={k.key}
              imageKey={k.key}
              label={k.label}
              tag={k.tag}
              targetVersionId={targetVersionId}
              isUnavailable={isUnavailable}
              onVersionsLoaded={handleVersionsLoaded}
              onZoom={setLightboxSrc}
            />
          );
        })}
      </div>

      <div className="footer-note">
        数据来源：
        <a href="https://sos70.ru" target="_blank" rel="noopener noreferrer">
          sos70.ru
        </a>
      </div>

      <Lightbox src={lightboxSrc} alt="SOSRFF" onClose={() => setLightboxSrc(null)} />
    </div>
  );
}
