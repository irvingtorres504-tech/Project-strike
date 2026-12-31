import { create } from 'zustand';
import {
  BombState, Phase, type AbilityId, type Cause, type PowerId, type PrimaryId, type Role, type SecondaryId, type Side, type Team, type ZoneSnap,
} from '@strike/shared';

export interface FeedItem {
  id: number;
  killer: string; killerTeam: Team;
  assist: string;
  victim: string; victimTeam: Team;
  weapon: Cause;
  head: boolean;
  mine: boolean;
}

/** `good` and `bad` colour a banner for Impostor rounds, where there are no team colours. */
export interface Banner { id: number; title: string; sub: string; tone: Team | 'neutral' | 'good' | 'bad' }

/** What the Use key would do here, besides planting and defusing. `label` completes "Press E to ...". */
export interface InteractPrompt { kind: 'crate' | 'body' | 'gun'; label: string }
/** Whoever is under the crosshair: a teammate, or anybody in Impostor mode. */
export interface Target { name: string; color: string; tag: string }

export interface HudState {
  alive: boolean;
  shielded: boolean;
  hp: number; armor: number;
  slot: 0 | 1 | 2; primary: PrimaryId | null; secondary: SecondaryId | null;
  mag: number; reserve: number;
  /** 0-1 in steps of 0.02. */
  stamina: number; winded: boolean; sprinting: boolean;
  /** Grenades left in the order of NADE_ORDER, as a string such as "1,0,2" so equal values compare equal. */
  nades: string; nade: 0 | 1 | 2;
  /** Streak ability: kills towards it (0 to STREAK_KILLS), extra uses left, and seconds left while it runs. */
  ability: AbilityId; boost: number; charges: number; abilityLeft: number;
  /** Damage the Aegis shield can still take. */
  overshield: number;
  power: PowerId | null; powerN: number;
  interact: InteractPrompt | null;
  target: Target | null;
  /** Hotspot: name of the active zone, who holds it, seconds until it moves, and whether the player stands in it. */
  zoneName: string; zoneHolder: ZoneSnap['holder']; zoneMoves: number; inZone: boolean;
  /** Impostor: own role this round (null before roles are dealt) and names of fellow impostors, comma separated. */
  role: Role | null; mates: string;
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
  death: { by: string; team: Team; weapon: Cause; head: boolean; hp: number } | null;
  result: { winner: Side; winnerIdx: number } | null;
  scoreboard: boolean;
  ping: number; fps: number;
  notice: string;
}

export const HUD_INITIAL: HudState = {
  alive: false, shielded: false, hp: 100, armor: 100, slot: 0, primary: 'rifle', secondary: 'pistol', mag: 0, reserve: 0, reload: 0,
  stamina: 1, winded: false, sprinting: false, nades: '0,0,0', nade: 0, ability: 'overdrive', boost: 0, charges: 0, abilityLeft: 0, overshield: 0,
  power: null, powerN: 0, interact: null, target: null, zoneName: '', zoneHolder: 'none', zoneMoves: 0, inZone: false, role: null, mates: '',
  phase: Phase.Warmup, seconds: -1, bomb: BombState.None, carrying: false, action: null, progress: 0, actor: 255,
  area: '', respawn: 0, scoped: false, spectating: '', feed: [], banner: null, death: null, result: null,
  scoreboard: false, ping: 0, fps: 0, notice: '',
};

export const useHud = create<HudState>(() => HUD_INITIAL);

/** Small objects are rebuilt every frame, so they compare by content. */
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const x = Object.entries(a), y = b as Record<string, unknown>;
  return x.length === Object.keys(b).length && x.every(([k, v]) => y[k] === v);
};

/** Write only what changed, so React renders nothing on quiet frames. */
export function setHud(patch: Partial<HudState>): void {
  const now = useHud.getState() as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (!same(now[k], v)) { useHud.setState(patch); return; }
  }
}

/** Per-frame values read directly by canvas and DOM refs, bypassing React. */
export const live = {
  /** Crosshair gap in pixels. */
  spread: 0,
  hitAt: 0, hitHead: false, hitKill: false,
  hurt: [] as { at: number; dx: number; dz: number; dmg: number }[],
  yaw: 0, x: 0, z: 0,
  /** 0-1: how white a flashbang has turned the screen right now, and how deep inside a cloud the camera is. */
  flash: 0, fogged: 0, fogColor: '#9aa0a4',
};
