/** Simulation constants shared by the authoritative server and the predicting client. */

export const TICK_RATE = 60;
export const TICK_DT = 1 / TICK_RATE;
/** One network snapshot every N ticks (60 / 3 = 20 Hz). */
export const SNAPSHOT_EVERY = 3;
/** Client input packets carry this many commands (60 / 2 = 30 packets per second). */
export const CMDS_PER_PACKET = 2;
/** Base interpolation delay for remote entities, in ticks (100 ms). */
export const INTERP_TICKS = 6;
/** Upper bound on lag compensation, in ticks (400 ms). */
export const MAX_REWIND_TICKS = 24;

export const MAX_PLAYERS = 10;
export const MIN_PLAYERS = 2;

export const PLAYER = {
  radius: 0.36,
  height: 1.8,
  crouchHeight: 1.25,
  eye: 1.64,
  crouchEye: 1.1,
  stepHeight: 0.45,
  runSpeed: 5.8,
  walkFactor: 0.5,
  crouchFactor: 0.42,
  adsFactor: 0.68,
  gravity: 19.5,
  jumpSpeed: 7.1,
  friction: 8,
  stopSpeed: 2,
  accel: 11,
  airAccel: 10,
  airWishCap: 0.9,
  /** Horizontal speed above which running footsteps are audible to others. */
  noisySpeed: 3.4,
} as const;

export const SPRINT = {
  /** Multiplier on run speed at full sprint. */
  factor: 1.38,
  /** Seconds of sprint in a full stamina bar, and seconds to refill it. */
  drainSeconds: 5.5,
  regenSeconds: 4,
  /** Once exhausted, sprinting waits until this much stamina is back. */
  recover: 0.25,
  /** How fast the sprint pose comes in and out, per second. */
  rampUp: 6,
  rampDown: 10,
  /** A weapon can only fire once the sprint pose has dropped below this. */
  fireBelow: 0.4,
} as const;

export const HEALTH_MAX = 100;
export const ARMOR_MAX = 100;

export const ROUND = {
  freezeSeconds: 5,
  liveSeconds: 105,
  bombSeconds: 40,
  endSeconds: 5,
  matchEndSeconds: 14,
  warmupCountdownSeconds: 4,
  plantSeconds: 3,
  defuseSeconds: 6,
  bombRadius: 17,
  bombDamage: 220,
  defuseRange: 1.9,
  pickupRange: 1.3,
} as const;

export const DM = {
  respawnSeconds: 2.5,
  protectionSeconds: 1.5,
  minuteOptions: [3, 5, 10, 15],
} as const;

/** Hotspot: two teams fight over one zone at a time. Holding it alone scores a point per second. */
export const HOTSPOT = {
  /** Seconds a zone stays active before the next one opens. */
  moveSeconds: 60,
  respawnSeconds: 4,
  /** The match ends at this many minutes even if nobody reached the goal. */
  limitMinutes: 12,
  goalOptions: [75, 150, 250],
} as const;

/** Impostor: everyone looks alike, a few are secretly out to kill the rest. */
export const IMPOSTOR = {
  minPlayers: 3,
  /** Time to spread out before roles are handed out. Nobody can be hurt. */
  prepSeconds: 12,
  liveSeconds: 240,
  /** One impostor for every this many players, at least one. */
  playersPerImpostor: 4,
  /** From this many players on, one innocent is a publicly known detective. */
  detectiveFrom: 5,
  inspectRange: 2,
  points: { enemy: 2, ally: -3, win: 3, inspect: 1 },
} as const;

/** Supply crates dropped by parachute during a match. */
export const CRATE = {
  firstSeconds: 20,
  everySeconds: 35,
  /** Descent time, from the moment it is announced to touchdown. */
  fallSeconds: 7,
  fallHeight: 34,
  /** Unopened crates on the map at once. */
  max: 2,
  range: 1.9,
} as const;

export const ROUND_WIN_OPTIONS = [3, 5, 8, 13];

/** How long a dropped player's character stays in the world, and how long the slot is kept. */
export const RECONNECT = {
  bodySeconds: 8,
  slotSeconds: 90,
} as const;

export type Team = 'attackers' | 'defenders' | 'none';
export type GameMode = 'bomb' | 'deathmatch' | 'hotspot' | 'impostor';
export const GAME_MODES: GameMode[] = ['bomb', 'hotspot', 'impostor', 'deathmatch'];
export type MapId = 'industrial' | 'desert' | 'downtown';

/** Attackers against defenders, as opposed to everyone wearing the same clothes. */
export const isTeamMode = (m: GameMode): boolean => m === 'bomb' || m === 'hotspot';
/** One life per round, as opposed to coming back a few seconds after dying. */
export const isRoundMode = (m: GameMode): boolean => m === 'bomb' || m === 'impostor';

export type Role = 'innocent' | 'detective' | 'impostor';
/** Who won a round. Impostor rounds are won by a side whose members were secret. */
export type Side = Team | 'innocents' | 'impostors';

/** In Impostor mode players are told apart by colour. Indexed by the player's room index. */
export const PLAYER_COLORS: { name: string; hex: string }[] = [
  { name: 'Red', hex: '#d13b34' }, { name: 'Blue', hex: '#2f63d6' }, { name: 'Green', hex: '#2f9a48' }, { name: 'Yellow', hex: '#e8cf3a' },
  { name: 'Purple', hex: '#8a45c9' }, { name: 'Orange', hex: '#ea7a24' }, { name: 'White', hex: '#e6e7e3' }, { name: 'Black', hex: '#33363d' },
  { name: 'Cyan', hex: '#35c9d6' }, { name: 'Pink', hex: '#ec7fc0' },
];

export const Phase = {
  Warmup: 0,
  Countdown: 1,
  Freeze: 2,
  Live: 3,
  Planted: 4,
  RoundEnd: 5,
  MatchEnd: 6,
} as const;
export type Phase = (typeof Phase)[keyof typeof Phase];

export const BombState = {
  None: 0,
  Carried: 1,
  Dropped: 2,
  Planted: 3,
  Defused: 4,
  Exploded: 5,
} as const;
export type BombState = (typeof BombState)[keyof typeof BombState];

export const Btn = {
  Forward: 1 << 0,
  Back: 1 << 1,
  Left: 1 << 2,
  Right: 1 << 3,
  Jump: 1 << 4,
  Walk: 1 << 5,
  Crouch: 1 << 6,
  Fire: 1 << 7,
  Ads: 1 << 8,
  Reload: 1 << 9,
  /** Plant, defuse, pick up, open a crate, inspect a body. */
  Use: 1 << 10,
  Slot1: 1 << 11,
  Slot2: 1 << 12,
  Slot3: 1 << 13,
  /** Drop the charge if carrying it, otherwise the weapon in hand. */
  Drop: 1 << 14,
  Sprint: 1 << 15,
  Nade: 1 << 16,
  NadeNext: 1 << 17,
  /** The streak ability chosen in the menu. */
  Ability: 1 << 18,
  /** The power found in a supply crate. */
  Power: 1 << 19,
} as const;
