'use client';

/* eslint-disable @next/next/no-img-element */
import { useState } from 'react';
import useSWR from 'swr';
import { type TimeSlot, parseWeatherData } from '@/lib/weather';
import Lightbox from './Lightbox';

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'https://www.yusteven.com';
const API_ENDPOINT = `${BACKEND_URL}/api/weather/all`;

const fetcher = async (url: string): Promise<TimeSlot[]> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Weather fetch failed');
  return parseWeatherData(await res.json());
};

interface WeatherViewerProps {
  initialData?: TimeSlot[];
}

export default function WeatherViewer({ initialData }: WeatherViewerProps) {
  const { data, error, isLoading } = useSWR(API_ENDPOINT, fetcher, {
    fallbackData: initialData,
    refreshInterval: 5 * 60 * 1000,
    revalidateOnFocus: false,
  });
  const [active, setActive] = useState(0);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const slots = data || [];
  const activeIdx = Math.min(active, Math.max(0, slots.length - 1));
  const current = slots[activeIdx];

  return (
    <div>
      {slots.length > 0 && (
        <div className="weather-strip">
          {slots.map((s, i) => (
            <button
              key={s.key}
              className={`weather-chip ${activeIdx === i ? 'active' : ''}`}
              onClick={() => setActive(i)}
            >
              <span className="weather-chip-hour">+{s.hours}h</span>
              <span className="weather-chip-time">{s.info?.forecastTime || '预报'}</span>
            </button>
          ))}
        </div>
      )}

      <div className="weather-grid">
        {current ? (
          <div className="weather-card">
            <div className="weather-card-head">
              <div className="weather-card-hour">
                +{current.hours}h <em>forecast</em>
              </div>
              <div className="weather-card-time">{current.info?.forecastTime || ''}</div>
            </div>
            <div className="weather-card-body">
              <img
                key={current.url}
                src={current.url}
                alt={`+${current.hours}h 天气预报`}
                className="weather-img"
                onClick={() => setLightboxSrc(current.url)}
              />
            </div>
          </div>
        ) : (
          <div className="weather-card">
            <div className="weather-card-body">
              <div className="weather-state">
                {isLoading && !initialData ? (
                  <>
                    <span className="spin" />
                    正在获取天气图…
                  </>
                ) : error ? (
                  '天气数据加载失败'
                ) : (
                  '暂无天气数据'
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="footer-note">
        Data source:{' '}
        <a
          href="https://charts.ecmwf.int/products/medium-mslp-rain"
          target="_blank"
          rel="noopener noreferrer"
        >
          ECMWF
        </a>{' '}
        · Medium range MSLP &amp; rain
      </div>

      <Lightbox src={lightboxSrc} alt="ECMWF" onClose={() => setLightboxSrc(null)} />
    </div>
  );
}
