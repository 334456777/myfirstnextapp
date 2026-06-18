'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Sidebar, { type SidebarCard } from './Sidebar';
import IdleClock from './IdleClock';
import LogViewer from './LogViewer';
import VersionViewer from './VersionViewer';
import WeatherViewer from './WeatherViewer';
import { IconClose } from './Icons';
import { sidebarCards, type CardConfig } from '@/lib/constants';
import { type TimeSlot } from '@/lib/weather';

// 主题/布局状态。原由右下 Tweaks 面板编辑，面板移除后仅从 localStorage 读取并应用；
// activeId（卡片选中）与 layout（侧栏 rail 折叠）仍在运行时改变。
interface TweakState {
  layout: 'left' | 'top' | 'rail';
  theme: 'light' | 'dark';
  font: 'default' | 'fraunces' | 'plex' | 'serif-only';
  density: 'comfortable' | 'compact';
  hue: number;
  activeId: string;
}

const TWEAK_DEFAULTS: TweakState = {
  layout: 'left',
  theme: 'light',
  font: 'default',
  density: 'comfortable',
  hue: 40,
  activeId: '',
};

interface MainContentProps {
  initialWeatherData?: TimeSlot[];
  initialVisibleCards?: string[];
}

function statusFor(card: CardConfig): SidebarCard['status'] {
  // 错误日志默认安静（灰点）；其余正常（绿点）
  return card.variant === 'error' ? 'idle' : 'ok';
}

export default function MainContent({ initialWeatherData, initialVisibleCards }: MainContentProps) {
  const [state, setState] = useState<TweakState>(TWEAK_DEFAULTS);
  const [hoverCard, setHoverCard] = useState<CardConfig | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const firstApply = useRef(true);

  // 仅客户端：挂载后加载已保存的 Tweaks，避免 SSR 水合不一致
  useEffect(() => {
    try {
      const saved = localStorage.getItem('dashboard-tweaks');
      if (saved) {
        // 挂载后加载持久化设置：首帧故意用默认值与 SSR 一致，再切换，避免水合不一致。
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setState((s) => ({ ...s, ...JSON.parse(saved) }));
      }
    } catch {
      /* ignore */
    }
  }, []);

  // state 变化时应用到 <html> 并持久化。
  // 跳过首次提交：首屏属性已由 layout 中的无闪烁脚本（读取同一 localStorage）设好，
  // 不能在加载完成前用默认值覆盖它。
  useEffect(() => {
    if (firstApply.current) {
      firstApply.current = false;
      return;
    }
    const d = document.documentElement;
    d.dataset.layout = state.layout;
    d.dataset.theme = state.theme;
    d.dataset.font = state.font;
    d.dataset.density = state.density;
    d.style.setProperty('--accent-h', String(state.hue));
    try {
      localStorage.setItem('dashboard-tweaks', JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state]);

  // 可见卡片过滤（生产按日志内容过滤；开发显示全部）
  const visibleCards: SidebarCard[] = useMemo(() => {
    const allowed =
      initialVisibleCards && initialVisibleCards.length
        ? new Set(initialVisibleCards)
        : new Set(sidebarCards.map((c) => c.id));
    return sidebarCards.filter((c) => allowed.has(c.id)).map((c) => ({ ...c, status: statusFor(c) }));
  }, [initialVisibleCards]);

  // 显示哪张卡：锁定优先，否则悬停预览
  const displayCardId = state.activeId || hoverCard?.id || '';
  const displayCard = sidebarCards.find((c) => c.id === displayCardId) || null;

  const onHover = (card: CardConfig) => {
    if (!state.activeId) setHoverCard(card);
  };
  const onLeave = () => {
    if (!state.activeId) setHoverCard(null);
  };
  const onClick = (card: CardConfig) => {
    setState((s) => ({ ...s, activeId: s.activeId === card.id ? '' : card.id }));
    setMobileNavOpen(false); // 手机上点选后收起抽屉
  };
  const closeActive = () => {
    setState((s) => ({ ...s, activeId: '' }));
    setHoverCard(null); // 同时清掉残留的悬停卡片，否则 displayCardId 会回退到它，内容不消失
  };

  // 移动端顶部栏标题：显示当前锁定的卡片标题，未选中时显示站点名
  const activeCard = sidebarCards.find((c) => c.id === state.activeId);
  const brandTitle = activeCard?.title || 'yusteven · 监控';
  const toggleCollapse = () =>
    setState((s) => ({ ...s, layout: s.layout === 'rail' ? 'left' : 'rail' }));

  const renderContent = () => {
    if (!displayCard) return <IdleClock />;
    if (displayCard.type === 'log')
      return (
        <LogViewer
          key={displayCard.id}
          dataUrl={displayCard.data || ''}
          isError={displayCard.variant === 'error'}
        />
      );
    if (displayCard.type === 'version') return <VersionViewer />;
    if (displayCard.type === 'weather') return <WeatherViewer initialData={initialWeatherData} />;
    return null;
  };

  return (
    <>
      <div className="app">
        <Sidebar
          cards={visibleCards}
          activeId={state.activeId}
          onHover={onHover}
          onLeave={onLeave}
          onClick={onClick}
          collapsed={state.layout === 'rail'}
          onToggleCollapse={toggleCollapse}
          mobileNavOpen={mobileNavOpen}
          onToggleMobileNav={() => setMobileNavOpen((v) => !v)}
          onCloseMobileNav={() => setMobileNavOpen(false)}
          brandTitle={brandTitle}
        />

        <main className="main">
          {displayCard && (
            <div className="main-header">
              <div>
                <div className="main-title">{displayCard.displayTitle || displayCard.title}</div>
                <div className="main-sub">{displayCard.sub}</div>
              </div>
              <div className="main-actions">
                {state.activeId && (
                  <button className="btn" onClick={closeActive}>
                    <IconClose />
                    关闭
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="main-body">{renderContent()}</div>
        </main>
      </div>
    </>
  );
}
