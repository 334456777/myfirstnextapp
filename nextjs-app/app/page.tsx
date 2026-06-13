import MainContent from '@/components/MainContent';
import { getVisibleCards } from '@/lib/data';
import { getWeatherData } from '@/lib/weather';

// 启用 ISR，每 5 分钟重新验证
export const revalidate = 300;

export default async function Home() {
  // 服务端预取数据（天气 + 可见卡片）
  const [weatherData, visibleCards] = await Promise.all([getWeatherData(), getVisibleCards()]);

  return <MainContent initialWeatherData={weatherData} initialVisibleCards={visibleCards} />;
}
