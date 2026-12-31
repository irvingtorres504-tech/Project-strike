import { create } from 'zustand';
import type { PrimaryId } from '@strike/shared';

export type Quality = 'low' | 'medium' | 'high';

export interface Settings {
  sensitivity: number;
  zoomSensitivity: number;
  invertY: boolean;
  fov: number;
  master: number;
  effects: number;
  ambience: number;
  quality: Quality;
  viewBob: boolean;
  showStats: boolean;
  crosshairColor: string;
  crosshairSize: number;
  crosshairGap: number;
  crosshairDot: boolean;
  primary: PrimaryId;
}

export const DEFAULTS: Settings = {
  sensitivity: 1, zoomSensitivity: 0.8, invertY: false, fov: 90,
  master: 0.8, effects: 1, ambience: 0.5,
  quality: 'medium', viewBob: true, showStats: false,
  crosshairColor: '#7dffb0', crosshairSize: 6, crosshairGap: 3, crosshairDot: false,
  primary: 'rifle',
};

const KEY = 'strike.settings';

function load(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    // Keep only known keys whose type still matches.
    const out = { ...DEFAULTS } as Record<string, unknown>;
    for (const [k, v] of Object.entries(DEFAULTS)) if (typeof raw[k] === typeof v) out[k] = raw[k];
    return out as unknown as Settings;
  } catch {
    return DEFAULTS;
  }
}

export const useSettings = create<Settings & { set: (p: Partial<Settings>) => void; reset: () => void }>((set, get) => ({
  ...load(),
  set: (p) => {
    set(p);
    const { set: _s, reset: _r, ...data } = get();
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* private mode */ }
  },
  reset: () => get().set({ ...DEFAULTS, primary: get().primary }),
}));

export const settings = (): Settings => useSettings.getState();
