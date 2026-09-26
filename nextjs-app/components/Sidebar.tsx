'use client';

import {
  IconLog,
  IconErr,
  IconWave,
  IconCloud,
  IconPanel,
  IconExternal,
  IconSparkle,
  IconAtom,
  IconBook,
  IconReceipt,
  IconMenu,
  IconClose,
} from './Icons';
import { useNow } from '@/lib/useNow';
import { sidebarLinks } from '@/lib/constants';
import type { CardConfig, SidebarLink } from '@/lib/constants';

export interface SidebarCard extends CardConfig {
  status: 'ok' | 'err' | 'idle';
}

interface SidebarProps {
  cards: SidebarCard[];
  activeId: string;
  onHover: (card: SidebarCard) => void;
  onLeave: () => void;
  onClick: (card: SidebarCard) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  /** 移动端：抽屉是否展开 */
  mobileNavOpen: boolean;
  /** 移动端：顶部栏按钮（展开/收起抽屉） */
  onToggleMobileNav: () => void;
  /** 移动端：收起抽屉（点选条目 / 点遮罩时调用） */
  onCloseMobileNav: () => void;
  /** 移动端顶部栏标题（当前选中卡片标题，未选中时为站点名） */
  brandTitle: string;
}

function cardIcon(card: SidebarCard) {
  if (card.type === 'log') return card.variant === 'error' ? <IconErr /> : <IconLog />;
  if (card.type === 'version') return <IconWave />;
  return <IconCloud />;
}

function linkIcon(link: SidebarLink) {
  if (link.icon === 'sparkle') return <IconSparkle />;
  if (link.icon === 'atom') return <IconAtom />;
  if (link.icon === 'book') return <IconBook />;
  return <IconReceipt />;
}

export default function Sidebar({
  cards,
  activeId,
  onHover,
  onLeave,
  onClick,
  collapsed,
  onToggleCollapse,
  mobileNavOpen,
  onToggleMobileNav,
  onCloseMobileNav,
  brandTitle,
}: SidebarProps) {
  const now = useNow(30000);

  const clock = now
    ? now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    : '--:--';

  return (
    <aside className={`sidebar ${mobileNavOpen ? 'mobile-open' : ''}`}>
      {/* 移动端顶部栏（仅 iPhone 显示）：菜单按钮 + 当前标题 + 状态时钟 */}
      <div className="sidebar-mobilebar">
        <button
          type="button"
          className="mobilebar-toggle"
          onClick={onToggleMobileNav}
          aria-label={mobileNavOpen ? '收起菜单' : '展开菜单'}
          aria-expanded={mobileNavOpen}
        >
          {mobileNavOpen ? <IconClose /> : <IconMenu />}
        </button>
        <span className="mobilebar-title">{brandTitle}</span>
        <span className="mobilebar-status">
          <span className="status-led" />
          <span className="mobilebar-clock">{clock}</span>
        </span>
      </div>

      <div className="card-list">
        {cards.map((card) => {
          const active = activeId === card.id;
          return (
            <button
              type="button"
              key={card.id}
              className={`card ${active ? 'active' : ''}`}
              onMouseEnter={() => onHover(card)}
              onMouseLeave={onLeave}
              onClick={() => onClick(card)}
            >
              <span className="card-icon">{cardIcon(card)}</span>
              <span className="card-title">{card.title}</span>
              <span
                className={`card-dot ${
                  card.status === 'idle' ? 'idle' : card.status === 'err' ? 'err' : ''
                }`}
              />
            </button>
          );
        })}

        <div className="card-section">外部链接</div>
        {sidebarLinks.map((link) => (
          <a
            key={link.id}
            className="card card-link"
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            title={`${link.title} — 在新标签页打开`}
            onClick={onCloseMobileNav}
          >
            <span className="card-icon">{linkIcon(link)}</span>
            <span className="card-title">{link.title}</span>
            <span className="card-ext" aria-label="在新标签页打开">
              <IconExternal />
            </span>
          </a>
        ))}
      </div>

      <div className="sidebar-footer">
        <span className="footer-status">
          <span className="status-led" />
          <span className="footer-status-text">All systems · {clock}</span>
        </span>
        <button
          type="button"
          className="sidebar-collapse-btn"
          onClick={onToggleCollapse}
          aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
          title={collapsed ? '展开侧栏' : '收起侧栏'}
        >
          <IconPanel />
        </button>
      </div>

      {/* 移动端抽屉遮罩（点击收起；仅 iPhone 抽屉展开时可见） */}
      <div className="sidebar-scrim" onClick={onCloseMobileNav} aria-hidden="true" />
    </aside>
  );
}
