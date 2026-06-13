'use client';

import { IconArrowLeft, IconMenu } from './Icons';
import { useNow } from '@/lib/useNow';

export default function IdleClock() {
  // null 表示尚未挂载（首屏占位），避免服务端/客户端时间不一致导致的水合告警
  const now = useNow(1000);

  const h = now ? String(now.getHours()).padStart(2, '0') : '--';
  const m = now ? String(now.getMinutes()).padStart(2, '0') : '--';
  const date = now
    ? now.toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        weekday: 'long',
      })
    : ' ';

  return (
    <div className="idle-screen">
      <div className="idle-inner">
        <div className="idle-clock">
          {h}
          <span className="idle-clock-colon" aria-hidden="true">
            :
          </span>
          {m}
        </div>
        <div className="idle-date">{date}</div>
        {/* 桌面：卡片在左侧栏；手机：卡片在顶部菜单（按媒体查询切换） */}
        <div className="idle-hint idle-hint-desktop">
          <IconArrowLeft />
          <span>选择左侧卡片以查看详情</span>
        </div>
        <div className="idle-hint idle-hint-mobile">
          <IconMenu />
          <span>点击上方菜单查看详情</span>
        </div>
      </div>
    </div>
  );
}
