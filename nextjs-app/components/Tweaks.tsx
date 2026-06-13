'use client';

import { IconClose } from './Icons';

export interface TweakState {
  layout: 'left' | 'top' | 'rail';
  theme: 'light' | 'dark';
  font: 'default' | 'fraunces' | 'plex' | 'serif-only';
  density: 'comfortable' | 'compact';
  hue: number;
  activeId: string;
}

export const TWEAK_DEFAULTS: TweakState = {
  layout: 'left',
  theme: 'light',
  font: 'default',
  density: 'comfortable',
  hue: 40,
  activeId: '',
};

const ACCENT_HUES: { label: string; h: number; chroma?: number }[] = [
  { label: 'Terracotta', h: 40 },
  { label: 'Graphite', h: 60, chroma: 0.01 },
  { label: 'Moss', h: 150 },
  { label: 'Ocean', h: 230 },
  { label: 'Plum', h: 340 },
];

interface Option<T> {
  label: string;
  value: T;
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Option<T>[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="tweak-segmented">
      {options.map((opt) => (
        <button
          key={opt.value}
          className={value === opt.value ? 'on' : ''}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className={`tweak-toggle ${value ? 'on' : ''}`} onClick={() => onChange(!value)}>
      <span className="tweak-toggle-label">{label}</span>
      <span className="switch" />
    </div>
  );
}

interface TweaksProps {
  open: boolean;
  onClose: () => void;
  state: TweakState;
  setState: (updater: (s: TweakState) => TweakState) => void;
  contentOptions: Option<string>[];
}

export default function Tweaks({ open, onClose, state, setState, contentOptions }: TweaksProps) {
  if (!open) return null;
  const set = <K extends keyof TweakState>(k: K, v: TweakState[K]) =>
    setState((s) => ({ ...s, [k]: v }));

  return (
    <div className="tweaks">
      <div className="tweaks-head">
        <div className="tweaks-title">Tweaks</div>
        <button className="tweaks-close" onClick={onClose} aria-label="关闭">
          <IconClose />
        </button>
      </div>
      <div className="tweaks-body">
        <div className="tweak">
          <div className="tweak-label">Layout</div>
          <Segmented
            options={[
              { label: 'Left', value: 'left' },
              { label: 'Top', value: 'top' },
              { label: 'Rail', value: 'rail' },
            ]}
            value={state.layout}
            onChange={(v) => set('layout', v)}
          />
        </div>

        <div className="tweak">
          <Toggle
            label="Dark mode"
            value={state.theme === 'dark'}
            onChange={(v) => set('theme', v ? 'dark' : 'light')}
          />
        </div>

        <div className="tweak">
          <div className="tweak-label">Typography</div>
          <Segmented
            options={[
              { label: 'Source Serif', value: 'default' },
              { label: 'Fraunces', value: 'fraunces' },
              { label: 'IBM Plex', value: 'plex' },
              { label: 'All-Serif', value: 'serif-only' },
            ]}
            value={state.font}
            onChange={(v) => set('font', v)}
          />
        </div>

        <div className="tweak">
          <div className="tweak-label">Density</div>
          <Segmented
            options={[
              { label: 'Comfortable', value: 'comfortable' },
              { label: 'Compact', value: 'compact' },
            ]}
            value={state.density}
            onChange={(v) => set('density', v)}
          />
        </div>

        <div className="tweak">
          <div className="tweak-label">Accent</div>
          <div className="tweak-swatches">
            {ACCENT_HUES.map((a) => (
              <button
                key={a.h}
                type="button"
                className={`tweak-swatch ${state.hue === a.h ? 'on' : ''}`}
                style={{ background: `oklch(0.62 ${a.chroma ?? 0.12} ${a.h})` }}
                title={a.label}
                aria-label={a.label}
                onClick={() => set('hue', a.h)}
              />
            ))}
          </div>
        </div>

        <div className="tweak">
          <div className="tweak-label">Active content</div>
          <Segmented options={contentOptions} value={state.activeId} onChange={(v) => set('activeId', v)} />
        </div>
      </div>
    </div>
  );
}
