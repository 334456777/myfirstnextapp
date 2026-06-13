import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'yusteven · 监控',
  description:
    '实时监控系统日志和图像查看器。包含常规日志、错误日志查看功能, 舒曼共振 SHM、SRF、SRA实时监控图像显示, ECMWF欧洲气象局天气预报, 支持触摸屏和桌面设备操作。',
  keywords: '舒曼共振, SHM, SRF, SRA, sosrff, 天气预报, ECMWF',
  authors: [{ name: 'yusteven' }],
  other: {
    copyright: '© 2026 All rights reserved by yusteven',
  },
};

// 无闪烁主题初始化：在首次绘制前，从 localStorage 读取已保存的 Tweaks，
// 把 data-* 属性与强调色应用到 <html>，避免明暗主题闪烁。
const THEME_INIT = `
(function () {
  try {
    var d = document.documentElement;
    var defaults = { layout: 'left', theme: 'light', font: 'default', density: 'comfortable', hue: 40 };
    var saved = {};
    try { saved = JSON.parse(localStorage.getItem('dashboard-tweaks') || '{}') || {}; } catch (e) {}
    var s = Object.assign({}, defaults, saved);
    d.setAttribute('data-layout', s.layout);
    d.setAttribute('data-theme', s.theme);
    d.setAttribute('data-font', s.font);
    d.setAttribute('data-density', s.density);
    d.style.setProperty('--accent-h', String(s.hue));
  } catch (e) {}
})();
`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="zh"
      data-layout="left"
      data-theme="light"
      data-font="default"
      data-density="comfortable"
      style={{ '--accent-h': '40' } as React.CSSProperties}
      suppressHydrationWarning
    >
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* 根布局中的全局字体链接（对所有页面生效）；App Router 下该规则的「单页」前提不适用 */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Source+Serif+4:ital,opsz,wght@0,8..60,300..700;1,8..60,300..700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Fraunces:opsz,wght@9..144,300..700&family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap"
        />
      </head>
      <body>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
        {children}
      </body>
    </html>
  );
}
