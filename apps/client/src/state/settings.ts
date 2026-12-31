import { create } from 'zustand';
import { isAbility, isPrimary, isSecondary, type AbilityId, type PrimaryId, type SecondaryId } from '@strike/shared';
import { cleanBinds, DEFAULT_BINDS, type Binds } from './binds.ts';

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
  /** Press once to keep going instead of holding the key. */
  toggleSprint: boolean;
  toggleCrouch: boolean;
  binds: Binds;
  /* Loadout, remembered between visits. */
  primary: PrimaryId;
  secondary: SecondaryId;
  ability: AbilityId;
}

export const DEFAULTS: Settings = {
  sensitivity: 1, zoomSensitivity: 0.8, invertY: false, fov: 90,
  master: 0.8, effects: 1, ambience: 0.5,
  quality: 'medium', viewBob: true, showStats: false,
  crosshairColor: '#7dffb0', crosshairSize: 6, crosshairGap: 3, crosshairDot: false,
  toggleSprint: false, toggleCrouch: false,
  binds: DEFAULT_BINDS,
  primary: 'rifle', secondary: 'pistol', ability: 'overdrive',
};

const KEY = 'strike.settings';

function load(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    // Keep only known keys whose type still matches.
    const out = { ...DEFAULTS } as Record<string, unknown>;
    for (const [k, v] of Object.entries(DEFAULTS)) if (typeof raw[k] === typeof v) out[k] = raw[k];
    const s = out as unknown as Settings;
    // Values that name something in the game may come from an older version.
    s.binds = cleanBinds(raw.binds);
    if (!isPrimary(s.primary)) s.primary = DEFAULTS.primary;
    if (!isSecondary(s.secondary)) s.secondary = DEFAULTS.secondary;
    if (!isAbility(s.ability)) s.ability = DEFAULTS.ability;
    return s;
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
  /** Everything except the loadout and the controls, which have their own button. */
  reset: () => {
    const { primary, secondary, ability, binds, toggleSprint, toggleCrouch } = get();
    get().set({ ...DEFAULTS, primary, secondary, ability, binds, toggleSprint, toggleCrouch });
  },
}));

export const settings = (): Settings => useSettings.getState();
