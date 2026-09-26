export interface CardConfig {
  id: string;
  title: string;
  type: 'log' | 'version' | 'weather';
  data: string | null;
  displayTitle: string;
  sub: string;
  variant?: 'default' | 'error';
}

// 根据环境选择日志路径：开发用本地 API，生产用静态文件
const isDev = process.env.NODE_ENV === 'development' || process.env.NEXT_PUBLIC_DEV_MODE === 'true';
const LOG_BASE_PATH = isDev ? '/api/logs?file=' : '/logs/';

export const sidebarCards: CardConfig[] = [
  {
    id: 'log1',
    title: '常规日志',
    type: 'log',
    data: `${LOG_BASE_PATH}urls.log`,
    displayTitle: '常规日志',
    sub: 'urls.log',
    variant: 'default',
  },
  {
    id: 'log2',
    title: '错误日志',
    type: 'log',
    data: `${LOG_BASE_PATH}critical_errors.log`,
    displayTitle: '错误日志',
    sub: 'critical_errors.log',
    variant: 'error',
  },
  {
    id: 'version1',
    title: 'SOSRFF',
    type: 'version',
    data: 'shm.jpg',
    displayTitle: '舒曼共振图像',
    sub: 'sos70.ru',
  },
  {
    id: 'weather1',
    title: '天气预报',
    type: 'weather',
    data: null,
    displayTitle: 'ECMWF Weather Forecast',
    sub: 'medium-mslp-rain',
  },
];

// 侧边栏外部链接（跳转到主机上的其他独立站点，新标签页打开）
export interface SidebarLink {
  id: string;
  title: string;
  href: string;
  icon: 'sparkle' | 'atom' | 'book' | 'receipt';
}

export const sidebarLinks: SidebarLink[] = [
  { id: 'cards', title: '落差扑克牌占卜', href: 'https://cards.yusteven.com', icon: 'sparkle' },
  { id: 'reactor', title: '核反应堆动画模拟', href: 'https://nuclear-reactor-psi.vercel.app/', icon: 'atom' },
  { id: 'tlr', title: '文件分享', href: 'https://files.yusteven.com', icon: 'book' },
  { id: 'pay', title: '月度账单', href: 'https://pay.yusteven.com', icon: 'receipt' },
];
