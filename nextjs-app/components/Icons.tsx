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

export const IconSliders = () => (
  <Icon>
    <path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h14M18 18h2" />
    <circle cx="16" cy="6" r="2" />
    <circle cx="8" cy="12" r="2" />
    <circle cx="16" cy="18" r="2" />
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
