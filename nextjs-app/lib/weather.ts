export interface WeatherInfo {
    name?: string;
    title?: string;
    description?: string;
    forecastTime?: string;
    [key: string]: string | undefined;
}

export interface TimeSlot {
    key: string;
    hours: number;
    url: string;
    info: WeatherInfo | null;
}

// 统一的环境变量处理
const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'https://www.yusteven.com';
const API_ENDPOINT = `${BACKEND_URL}/api/weather/all`;

// ✅ 1. 抽离纯解析逻辑
interface RawWeatherResponse {
    data?: Record<string, { data?: { link?: { href?: string }; attributes?: WeatherInfo } }>;
    meta?: Record<string, { usedValidTime?: string; usedBaseTime?: string; fromCache?: boolean }>;
}

// 把后端的 UTC 有效时间（如 2026-06-13T15:00:00Z）格式化为本地「MM-DD HH:mm」
function formatForecast(iso?: string): string | undefined {
    if (!iso) return undefined;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return undefined;
    return d.toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export function parseWeatherData(rawData: RawWeatherResponse): TimeSlot[] {
    if (!rawData || !rawData.data) return [];

    const slots: TimeSlot[] = [];
    for (const [key, value] of Object.entries(rawData.data)) {
        if (value?.data?.link?.href) {
            const hours = parseInt(key.substring(1));
            const attrs = value.data.attributes || null;
            // 预报时刻：优先用 attributes 自带，否则回退到 meta 的有效时间
            const forecastTime = attrs?.forecastTime || formatForecast(rawData.meta?.[key]?.usedValidTime);
            const info: WeatherInfo | null = attrs
                ? { ...attrs, forecastTime }
                : forecastTime
                  ? { forecastTime }
                  : null;
            slots.push({ key, hours, url: value.data.link.href, info });
        }
    }
    // 按时间排序
    return slots.sort((a, b) => a.hours - b.hours);
}

// 服务端获取函数
export async function getWeatherData(): Promise<TimeSlot[]> {
    try {
        const response = await fetch(API_ENDPOINT, {
            next: { revalidate: 300 }
        });

        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const result = await response.json();
        // ✅ 复用解析逻辑
        return parseWeatherData(result);
    } catch (error) {
        console.error('Error fetching weather data:', error);
        return [];
    }
}
