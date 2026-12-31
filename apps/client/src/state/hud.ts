import { create } from 'zustand';
import { BombState, Phase, type PrimaryId, type Team, type WeaponId } from '@strike/shared';

export interface FeedItem {
  id: number;
  killer: string; killerTeam: Team;
  assist: string;
  victim: string; victimTeam: Team;
  weapon: WeaponId | 'bomb' | 'fall';
  head: boolean;
  mine: boolean;
}

export interface Banner { id: number; title: string; sub: string; tone: Team | 'neutral' }

export interface HudState {
  alive: boolean;
  shielded: boolean;
  hp: number; armor: number;
  slot: 0 | 1 | 2; primary: PrimaryId;
  mag: number; reserve: number;
  reload: number;
  phase: Phase; seconds: number;
  bomb: BombState; carrying: boolean;
  action: 'plant' | 'defuse' | null;
  progress: number; actor: number;
  area: string;
  respawn: number;
  scoped: boolean;
  spectating: string;
  feed: FeedItem[];
  banner: Banner | null;
  death: { by: string; team: Team; weapon: WeaponId | 'bomb' | 'fall'; head: boolean; hp: number } | null;
  result: { winner: Team; winnerIdx: number } | null;
  scoreboard: boolean;
  ping: number; fps: number;
  notice: string;
}

export const HUD_INITIAL: HudState = {
  alive: false, shielded: false, hp: 100, armor: 100, slot: 0, primary: 'rifle', mag: 0, reserve: 0, reload: 0,
  phase: Phase.Warmup, seconds: -1, bomb: BombState.None, carrying: false, action: null, progress: 0, actor: 255,
  area: '', respawn: 0, scoped: false, spectating: '', feed: [], banner: null, death: null, result: null,
  scoreboard: false, ping: 0, fps: 0, notice: '',
};

export const useHud = create<HudState>(() => HUD_INITIAL);

/** Write only what changed, so React renders nothing on quiet frames. */
export function setHud(patch: Partial<HudState>): void {
  const now = useHud.getState() as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (now[k] !== v) { useHud.setState(patch); return; }
  }
}

/** Per-frame values read directly by canvas and DOM refs, bypassing React. */
export const live = {
  /** Crosshair gap in pixels. */
  spread: 0,
  hitAt: 0, hitHead: false, hitKill: false,
  hurt: [] as { at: number; dx: number; dz: number; dmg: number }[],
  yaw: 0, x: 0, z: 0,
  flash: 0,
};
