/** Grenades, streak abilities and supply-crate powers. Every number that affects them lives here. */

/* ------------------------------------------------------------------ */
/* Grenades                                                            */
/* ------------------------------------------------------------------ */

export type NadeId = 'frag' | 'flash' | 'smoke';
/** Order is part of the wire format. */
export const NADE_ORDER: NadeId[] = ['frag', 'flash', 'smoke'];

export interface NadeDef { id: NadeId; name: string; blurb: string; /** Seconds from leaving the hand to going off. */ fuse: number; /** Carried at spawn. */ start: number }
export const NADES: Record<NadeId, NadeDef> = {
  frag: { id: 'frag', name: 'Frag grenade', blurb: 'Explodes after two seconds. Bounces off walls.', fuse: 2.1, start: 1 },
  flash: { id: 'flash', name: 'Flashbang', blurb: 'Blinds anyone looking at it. Look away before it goes off.', fuse: 1.4, start: 1 },
  smoke: { id: 'smoke', name: 'Smoke grenade', blurb: 'A cloud that blocks sight for fifteen seconds.', fuse: 1.6, start: 1 },
};

/** Most of one kind a player can carry. Two bits each on the wire. */
export const NADE_MAX = 3;

export const THROW = {
  /** Whole throw animation, and how much of it is left when the grenade leaves the hand. */
  seconds: 0.6,
  release: 0.36,
  speed: 17,
  lift: 2.6,
  gravity: 15,
  radius: 0.08,
  /** Share of speed kept when bouncing, and of sliding speed kept on each ground contact. */
  bounce: 0.42,
  friction: 0.72,
} as const;

export const FRAG = { radius: 8, damage: 135, /** Share of damage that ignores armor. */ armorPen: 0.7, selfMult: 0.6 } as const;
export const FLASH = { radius: 26, seconds: 3.6 } as const;
export const SMOKE = { radius: 4.2, seconds: 15, /** Seconds to grow to full size. */ grow: 0.8 } as const;

/* ------------------------------------------------------------------ */
/* Streak abilities: chosen in the menu, charged by kills              */
/* ------------------------------------------------------------------ */

/** Kills that fill the boost. */
export const STREAK_KILLS = 3;

export type AbilityId = 'overdrive' | 'aegis' | 'recon' | 'airstrike' | 'blink' | 'phantom';
/** Order is part of the wire format. */
export const ABILITY_ORDER: AbilityId[] = ['overdrive', 'aegis', 'recon', 'airstrike', 'blink', 'phantom'];

export interface AbilityDef { id: AbilityId; name: string; blurb: string; /** Seconds it lasts, 0 when instant. */ seconds: number; color: string }
export const ABILITIES: Record<AbilityId, AbilityDef> = {
  overdrive: { id: 'overdrive', name: 'Overdrive', blurb: 'Run a quarter faster, reload faster and sprint without tiring for 9 seconds.', seconds: 9, color: '#ffb02e' },
  aegis: { id: 'aegis', name: 'Aegis', blurb: 'An energy shield that soaks up 100 damage for 14 seconds.', seconds: 14, color: '#4fb8ff' },
  recon: { id: 'recon', name: 'Recon Sweep', blurb: 'You and your team see every enemy through walls for 6 seconds.', seconds: 6, color: '#ff5b78' },
  airstrike: { id: 'airstrike', name: 'Airstrike', blurb: 'Six bombs fall in a line where you are aiming. Roofs stop them.', seconds: 0, color: '#ff6a3a' },
  blink: { id: 'blink', name: 'Blink', blurb: 'Teleport up to 13 metres straight ahead. Walls stop you. Three uses.', seconds: 0, color: '#a77bff' },
  phantom: { id: 'phantom', name: 'Phantom', blurb: 'Nearly invisible and silent for 8 seconds. Firing ends it.', seconds: 8, color: '#8de0c4' },
};
export const isAbility = (v: unknown): v is AbilityId => typeof v === 'string' && (ABILITY_ORDER as string[]).includes(v);

export const OVERDRIVE = { speed: 1.25, reload: 1.6 } as const;
export const AEGIS = { shield: 100 } as const;
export const AIRSTRIKE = { bombs: 6, spacing: 4.2, delay: 1.8, every: 0.16, radius: 7, damage: 150, armorPen: 0.75, range: 120 } as const;
export const BLINK = { distance: 13, uses: 3 } as const;

/* ------------------------------------------------------------------ */
/* Crate powers: found in supply drops                                 */
/* ------------------------------------------------------------------ */

export type PowerId = 'dash' | 'updraft' | 'mend' | 'eclipse' | 'ember' | 'sonar';
/** Order is part of the wire format. */
export const POWER_ORDER: PowerId[] = ['dash', 'updraft', 'mend', 'eclipse', 'ember', 'sonar'];

export interface PowerDef { id: PowerId; name: string; blurb: string; uses: number; color: string }
export const POWERS: Record<PowerId, PowerDef> = {
  dash: { id: 'dash', name: 'Slipstream', blurb: 'Dash in the direction you are moving.', uses: 3, color: '#7fe3ff' },
  updraft: { id: 'updraft', name: 'Updraft', blurb: 'Launch yourself up to the next floor. The landing never hurts.', uses: 3, color: '#c9f2ff' },
  mend: { id: 'mend', name: 'Mend', blurb: 'Restore all your health and armor.', uses: 1, color: '#5fe08a' },
  eclipse: { id: 'eclipse', name: 'Eclipse', blurb: 'Drop a dark cloud where you are aiming, up to 40 metres away.', uses: 2, color: '#7a5cff' },
  ember: { id: 'ember', name: 'Ember', blurb: 'Set the ground on fire where you are aiming for 7 seconds.', uses: 2, color: '#ff7a2a' },
  sonar: { id: 'sonar', name: 'Sonar', blurb: 'Reveal every enemy within 30 metres for 5 seconds.', uses: 2, color: '#ffd84a' },
};

export const DASH = { speed: 21, seconds: 0.24 } as const;
/** Upward speed: enough for a 4 metre rise. */
export const UPDRAFT = { speed: 12.6 } as const;
export const ECLIPSE = { radius: 4.4, seconds: 14, range: 40 } as const;
export const EMBER = { radius: 3.4, seconds: 7, range: 40, /** Per hit, five hits a second. */ damage: 7, every: 0.2 } as const;
export const SONAR = { radius: 30, seconds: 5 } as const;
