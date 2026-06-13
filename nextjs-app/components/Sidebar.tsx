'use client';

import {
  IconLog,
  IconErr,
  IconWave,
  IconCloud,
  IconPanel,
  IconExternal,
  IconSparkle,
  IconBook,
  IconReceipt,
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
}

function cardIcon(card: SidebarCard) {
  if (card.type === 'log') return card.variant === 'error' ? <IconErr /> : <IconLog />;
  if (card.type === 'version') return <IconWave />;
  return <IconCloud />;
}

function linkIcon(link: SidebarLink) {
  if (link.icon === 'sparkle') return <IconSparkle />;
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
}: SidebarProps) {
  const now = useNow(30000);

  const clock = now
    ? now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    : '--:--';

  return (
    <aside className="sidebar">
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
    </aside>
  );
}
