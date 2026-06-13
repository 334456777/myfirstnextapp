'use client';

import { IconLog, IconErr, IconWave, IconCloud, IconPanel } from './Icons';
import { useNow } from '@/lib/useNow';
import type { CardConfig } from '@/lib/constants';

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
