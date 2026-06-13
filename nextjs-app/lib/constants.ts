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
