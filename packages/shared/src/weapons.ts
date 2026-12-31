/** Original weapon arsenal. Every number that affects gameplay lives here. */

export type WeaponId = 'rifle' | 'carbine' | 'smg' | 'dmr' | 'sniper' | 'shotgun' | 'lmg' | 'pistol' | 'autopistol' | 'revolver' | 'knife';
export type PrimaryId = Extract<WeaponId, 'rifle' | 'carbine' | 'smg' | 'dmr' | 'sniper' | 'shotgun' | 'lmg'>;
export type SecondaryId = Extract<WeaponId, 'pistol' | 'autopistol' | 'revolver'>;
/** Anything that can lie on the ground and be picked up. */
export type GunId = PrimaryId | SecondaryId;

/** Order is part of the wire format: at most sixteen fit. */
export const WEAPON_ORDER: WeaponId[] = ['rifle', 'carbine', 'smg', 'dmr', 'sniper', 'shotgun', 'lmg', 'pistol', 'autopistol', 'revolver', 'knife'];
export const PRIMARIES: PrimaryId[] = ['rifle', 'carbine', 'smg', 'dmr', 'sniper', 'shotgun', 'lmg'];
export const SECONDARIES: SecondaryId[] = ['pistol', 'autopistol', 'revolver'];

export interface WeaponDef {
  id: WeaponId;
  name: string;
  kind: string;
  blurb: string;
  slot: 0 | 1 | 2;
  auto: boolean;
  /** Damage per bullet or pellet at point blank, before armor. */
  damage: number;
  headMult: number;
  legMult: number;
  /** Fraction of damage that ignores armor. */
  armorPen: number;
  pellets: number;
  rpm: number;
  mag: number;
  reserve: number;
  reloadTime: number;
  /** Shell-by-shell reload: reloadTime is per shell. */
  perShell: boolean;
  drawTime: number;
  /** Multiplier on run speed while held. */
  moveFactor: number;
  range: number;
  /** Damage is multiplied by falloff ^ (distance / 10 m). */
  falloff: number;
  /** Spread half-angles in radians. */
  spread: { base: number; ads: number; move: number; air: number; perShot: number; max: number };
  /** Recoil: view kick per shot in radians, pattern multipliers and recovery rate. */
  recoil: { pitch: number; yaw: number; recover: number; pattern: [number, number][] };
  /** Aim-down-sights: field-of-view divider and time to reach it. */
  ads: { zoom: number; time: number; scope: boolean };
  /** Suppressed: quiet, no muzzle flash, and firing does not show on the enemy radar. */
  silent?: boolean;
}

const AR_PATTERN: [number, number][] = [
  [1.0, 0.0], [1.05, -0.1], [1.1, 0.12], [1.05, 0.25], [1.0, 0.32], [0.85, 0.2],
  [0.7, -0.15], [0.55, -0.6], [0.45, -0.85], [0.4, -0.7], [0.35, -0.3], [0.4, 0.2],
  [0.35, 0.65], [0.35, 0.95], [0.3, 0.85], [0.35, 0.45], [0.3, -0.1], [0.3, -0.55],
  [0.35, -0.9], [0.3, -0.8], [0.3, -0.35], [0.3, 0.15], [0.3, 0.6], [0.3, 0.85],
];
const SMG_PATTERN: [number, number][] = [
  [0.8, 0.1], [0.9, -0.2], [0.95, 0.3], [0.8, -0.35], [0.7, 0.4], [0.6, 0.5],
  [0.5, 0.2], [0.5, -0.4], [0.45, -0.7], [0.45, -0.5], [0.4, 0.1], [0.4, 0.6],
];

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rifle: {
    id: 'rifle',
    name: 'KR-7 Vanguard',
    kind: 'Assault rifle',
    blurb: 'Hard-hitting all-rounder. Tap at range, control the climb up close.',
    slot: 0, auto: true,
    damage: 33, headMult: 4.7, legMult: 0.75, armorPen: 0.77, pellets: 1,
    rpm: 600, mag: 30, reserve: 90, reloadTime: 2.4, perShell: false, drawTime: 0.65,
    moveFactor: 0.9, range: 120, falloff: 0.98,
    spread: { base: 0.0075, ads: 0.0016, move: 0.045, air: 0.12, perShot: 0.0022, max: 0.034 },
    recoil: { pitch: 0.0155, yaw: 0.0095, recover: 7.5, pattern: AR_PATTERN },
    ads: { zoom: 1.35, time: 0.2, scope: false },
  },
  carbine: {
    id: 'carbine',
    name: 'Kestrel SD',
    kind: 'Suppressed carbine',
    blurb: 'Quiet and flashless. Firing it does not show you on the enemy radar.',
    slot: 0, auto: true,
    damage: 28, headMult: 4.3, legMult: 0.75, armorPen: 0.7, pellets: 1,
    rpm: 660, mag: 25, reserve: 100, reloadTime: 2.2, perShell: false, drawTime: 0.6,
    moveFactor: 0.94, range: 100, falloff: 0.93,
    spread: { base: 0.0085, ads: 0.0024, move: 0.036, air: 0.11, perShot: 0.0018, max: 0.03 },
    recoil: { pitch: 0.0118, yaw: 0.0082, recover: 8.2, pattern: AR_PATTERN },
    ads: { zoom: 1.35, time: 0.18, scope: false },
    silent: true,
  },
  smg: {
    id: 'smg',
    name: 'Wasp-9',
    kind: 'Compact SMG',
    blurb: 'Fast, light and accurate on the move. Loses its bite past 20 metres.',
    slot: 0, auto: true,
    damage: 23, headMult: 3.6, legMult: 0.8, armorPen: 0.6, pellets: 1,
    rpm: 880, mag: 32, reserve: 128, reloadTime: 2.0, perShell: false, drawTime: 0.5,
    moveFactor: 1.0, range: 80, falloff: 0.88,
    spread: { base: 0.012, ads: 0.0055, move: 0.018, air: 0.07, perShot: 0.0016, max: 0.036 },
    recoil: { pitch: 0.0085, yaw: 0.0075, recover: 9, pattern: SMG_PATTERN },
    ads: { zoom: 1.25, time: 0.14, scope: false },
  },
  dmr: {
    id: 'dmr',
    name: 'Longbow DMR',
    kind: 'Marksman rifle',
    blurb: 'Semi-automatic with a mid-range scope. Two to the chest, one to the head.',
    slot: 0, auto: false,
    damage: 58, headMult: 2.7, legMult: 0.75, armorPen: 0.88, pellets: 1,
    rpm: 210, mag: 12, reserve: 48, reloadTime: 2.7, perShell: false, drawTime: 0.8,
    moveFactor: 0.86, range: 160, falloff: 0.99,
    spread: { base: 0.032, ads: 0.0007, move: 0.06, air: 0.14, perShot: 0.004, max: 0.05 },
    recoil: { pitch: 0.027, yaw: 0.008, recover: 7, pattern: [[1, 0.3], [1, -0.4], [1, 0.45], [1, -0.25]] },
    ads: { zoom: 2.6, time: 0.22, scope: true },
  },
  sniper: {
    id: 'sniper',
    name: 'Harrier LR',
    kind: 'Sniper rifle',
    blurb: 'Bolt-action. One round to the chest is enough. Useless from the hip.',
    slot: 0, auto: false,
    damage: 118, headMult: 3, legMult: 0.72, armorPen: 0.97, pellets: 1,
    rpm: 42, mag: 5, reserve: 25, reloadTime: 3.3, perShell: false, drawTime: 1.0,
    moveFactor: 0.8, range: 200, falloff: 0.995,
    spread: { base: 0.065, ads: 0.0004, move: 0.09, air: 0.16, perShot: 0, max: 0.2 },
    recoil: { pitch: 0.05, yaw: 0.008, recover: 5, pattern: [[1, 0.4], [1, -0.4]] },
    ads: { zoom: 4.2, time: 0.24, scope: true },
  },
  shotgun: {
    id: 'shotgun',
    name: 'Breaker 12',
    kind: 'Pump shotgun',
    blurb: 'Nine pellets. Owns doorways, loads one shell at a time.',
    slot: 0, auto: false,
    damage: 19, headMult: 1.8, legMult: 0.8, armorPen: 0.6, pellets: 9,
    rpm: 72, mag: 7, reserve: 28, reloadTime: 0.52, perShell: true, drawTime: 0.7,
    moveFactor: 0.92, range: 45, falloff: 0.62,
    spread: { base: 0.05, ads: 0.038, move: 0.012, air: 0.03, perShot: 0, max: 0.09 },
    recoil: { pitch: 0.045, yaw: 0.014, recover: 6, pattern: [[1, 0.3], [1, -0.4], [1, 0.1]] },
    ads: { zoom: 1.2, time: 0.2, scope: false },
  },
  lmg: {
    id: 'lmg',
    name: 'Bastion 80',
    kind: 'Light machine gun',
    blurb: 'Eighty rounds without a pause. Heavy, slow to reload, steady when crouched.',
    slot: 0, auto: true,
    damage: 31, headMult: 4, legMult: 0.8, armorPen: 0.8, pellets: 1,
    rpm: 700, mag: 80, reserve: 160, reloadTime: 4.6, perShell: false, drawTime: 1.1,
    moveFactor: 0.76, range: 130, falloff: 0.97,
    spread: { base: 0.015, ads: 0.0042, move: 0.06, air: 0.16, perShot: 0.0011, max: 0.03 },
    recoil: { pitch: 0.0112, yaw: 0.0098, recover: 7, pattern: AR_PATTERN },
    ads: { zoom: 1.3, time: 0.32, scope: false },
  },
  pistol: {
    id: 'pistol',
    name: 'Talon P2',
    kind: 'Pistol',
    blurb: 'Reliable sidearm. Quick to draw, sharp on the first shot.',
    slot: 1, auto: false,
    damage: 29, headMult: 4, legMult: 0.75, armorPen: 0.58, pellets: 1,
    rpm: 400, mag: 13, reserve: 52, reloadTime: 1.7, perShell: false, drawTime: 0.35,
    moveFactor: 1.0, range: 70, falloff: 0.9,
    spread: { base: 0.0065, ads: 0.0028, move: 0.02, air: 0.08, perShot: 0.007, max: 0.045 },
    recoil: { pitch: 0.019, yaw: 0.007, recover: 9, pattern: [[1, 0.3], [1, -0.5], [1, 0.5], [1, -0.2]] },
    ads: { zoom: 1.2, time: 0.12, scope: false },
  },
  autopistol: {
    id: 'autopistol',
    name: 'Hornet MP',
    kind: 'Machine pistol',
    blurb: 'Empties twenty rounds in just over a second. For very close corners.',
    slot: 1, auto: true,
    damage: 19, headMult: 3.2, legMult: 0.8, armorPen: 0.5, pellets: 1,
    rpm: 980, mag: 20, reserve: 80, reloadTime: 1.8, perShell: false, drawTime: 0.4,
    moveFactor: 1.0, range: 50, falloff: 0.8,
    spread: { base: 0.016, ads: 0.009, move: 0.016, air: 0.07, perShot: 0.0032, max: 0.055 },
    recoil: { pitch: 0.0125, yaw: 0.0095, recover: 9, pattern: SMG_PATTERN },
    ads: { zoom: 1.15, time: 0.12, scope: false },
  },
  revolver: {
    id: 'revolver',
    name: 'Ironhand .44',
    kind: 'Heavy revolver',
    blurb: 'Six rounds that hit like a rifle. Make each one count.',
    slot: 1, auto: false,
    damage: 57, headMult: 3, legMult: 0.8, armorPen: 0.86, pellets: 1,
    rpm: 140, mag: 6, reserve: 24, reloadTime: 2.6, perShell: false, drawTime: 0.5,
    moveFactor: 0.97, range: 90, falloff: 0.92,
    spread: { base: 0.008, ads: 0.0022, move: 0.035, air: 0.12, perShot: 0.02, max: 0.06 },
    recoil: { pitch: 0.048, yaw: 0.012, recover: 6.5, pattern: [[1, 0.35], [1, -0.4], [1, 0.2]] },
    ads: { zoom: 1.3, time: 0.16, scope: false },
  },
  knife: {
    id: 'knife',
    name: 'Fang',
    kind: 'Combat knife',
    blurb: 'Left click slashes, right click stabs. From behind it ends the argument.',
    slot: 2, auto: true,
    damage: 40, headMult: 1, legMult: 1, armorPen: 0.85, pellets: 1,
    rpm: 130, mag: 0, reserve: 0, reloadTime: 0, perShell: false, drawTime: 0.3,
    moveFactor: 1.08, range: 1.9, falloff: 1,
    spread: { base: 0, ads: 0, move: 0, air: 0, perShot: 0, max: 0 },
    recoil: { pitch: 0, yaw: 0, recover: 8, pattern: [[0, 0]] },
    ads: { zoom: 1, time: 0.1, scope: false },
  },
};

export const KNIFE_HEAVY = { damage: 75, cooldown: 1.0, backstabMult: 2.6 } as const;

export const isPrimary = (v: unknown): v is PrimaryId =>
  typeof v === 'string' && (PRIMARIES as string[]).includes(v);
export const isSecondary = (v: unknown): v is SecondaryId =>
  typeof v === 'string' && (SECONDARIES as string[]).includes(v);

export const weaponIndex = (id: WeaponId): number => WEAPON_ORDER.indexOf(id);
export const weaponFromIndex = (i: number): WeaponId => WEAPON_ORDER[i] ?? 'knife';

export type HitZone = 'head' | 'body' | 'legs';

/** Damage split between health and armor for one bullet. */
export function computeDamage(
  def: WeaponDef, base: number, zone: HitZone, distance: number, armor: number,
): { health: number; armor: number } {
  const zoneMult = zone === 'head' ? def.headMult : zone === 'legs' ? def.legMult : 1;
  const raw = base * zoneMult * Math.pow(def.falloff, distance / 10);
  // Legs are never armored, as in most tactical shooters.
  if (armor <= 0 || zone === 'legs') return { health: Math.round(raw), armor: 0 };
  const through = raw * def.armorPen;
  const absorbed = Math.min(armor, (raw - through) * 0.5);
  return { health: Math.round(through), armor: Math.ceil(absorbed) };
}
