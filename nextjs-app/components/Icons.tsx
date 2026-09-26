// components/Icons.tsx
// 干净的单线条图标（1.5px 描边），无 emoji。与设计稿一致。
import type { ReactNode } from 'react';

interface IconProps {
  size?: number;
  children: ReactNode;
}

function Icon({ size = 18, children }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const IconLog = () => (
  <Icon>
    <path d="M4 4h11l5 5v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" />
    <path d="M14 4v5h5" />
    <path d="M7 13h8M7 17h5M7 9h3" />
  </Icon>
);

export const IconErr = () => (
  <Icon>
    <path d="M10.3 3.7L2.7 17a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0z" />
    <path d="M12 9v5" />
    <circle cx="12" cy="17.5" r="0.6" fill="currentColor" />
  </Icon>
);

export const IconWave = () => (
  <Icon>
    <path d="M2 12c2 0 2-4 4-4s2 8 4 8 2-12 4-12 2 8 4 8 2-4 4-4" />
  </Icon>
);

export const IconCloud = () => (
  <Icon>
    <path d="M17 16a4 4 0 0 0 0-8 5 5 0 0 0-9.7-1.3A3.5 3.5 0 0 0 7.5 16H17z" />
    <path d="M9 20l-1 2M13 20l-1 2M17 20l-1 2" />
  </Icon>
);

export const IconClose = () => (
  <Icon>
    <path d="M18 6L6 18M6 6l12 12" />
  </Icon>
);

export const IconChevLeft = () => (
  <Icon>
    <path d="M15 18l-6-6 6-6" />
  </Icon>
);
export const IconChevRight = () => (
  <Icon>
    <path d="M9 18l6-6-6-6" />
  </Icon>
);
export const IconChevUp = () => (
  <Icon>
    <path d="M18 15l-6-6-6 6" />
  </Icon>
);
export const IconChevDown = () => (
  <Icon>
    <path d="M6 9l6 6 6-6" />
  </Icon>
);

// 移动端「菜单」（顶部栏展开抽屉）
export const IconMenu = () => (
  <Icon>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Icon>
);

export const IconArrowLeft = () => (
  <Icon>
    <path d="M19 12H5M12 19l-7-7 7-7" />
  </Icon>
);

export const IconRefresh = () => (
  <Icon>
    <path d="M23 4v6h-6M1 20v-6h6" />
    <path d="M3.5 9a9 9 0 0 1 14.8-3.3L23 10M1 14l4.7 4.3A9 9 0 0 0 20.5 15" />
  </Icon>
);

// 侧栏折叠图标（Claude 风格的面板）
export const IconPanel = () => (
  <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <rect x="2.5" y="3.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.4" />
    <line
      x1="6.75"
      y1="3.75"
      x2="6.75"
      y2="14.25"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
    />
  </svg>
);

// 「新标签页跳转」外链提示图标（右侧）
export const IconExternal = () => (
  <Icon>
    <path d="M14 4h6v6" />
    <path d="M20 4l-9 9" />
    <path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" />
  </Icon>
);

// 落差扑克牌占卜（神秘/占卜 — 四角星）
export const IconSparkle = () => (
  <Icon>
    <path d="M12 2l2.1 6.4L20.5 10l-6.4 2.1L12 18l-2.1-6.4L3.5 10l6.4-1.6L12 2z" />
  </Icon>
);

// 天龙人信息汇总（信息册/笔记）
export const IconBook = () => (
  <Icon>
    <path d="M5 4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v15H6a1 1 0 0 0-1 1V4z" />
    <path d="M5 19a1 1 0 0 0 1 1h13" />
    <path d="M9 7h7M9 11h7" />
  </Icon>
);

// 月度账单（收据）
export const IconReceipt = () => (
  <Icon>
    <path d="M6 3h12v18l-3-1.6L12 21l-3-1.6L6 21V3z" />
    <path d="M9.5 8h5M9.5 12h5" />
  </Icon>
);

// 核反应堆动画模拟（原子）
export const IconAtom = () => (
  <Icon>
    <circle cx="12" cy="12" r="1.5" />
    <ellipse cx="12" cy="12" rx="9" ry="3.5" />
    <ellipse cx="12" cy="12" rx="9" ry="3.5" transform="rotate(60 12 12)" />
    <ellipse cx="12" cy="12" rx="9" ry="3.5" transform="rotate(120 12 12)" />
  </Icon>
);
