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

export const ROUND_WIN_OPTIONS = [3, 5, 8, 13];

/** How long a dropped player's character stays in the world, and how long the slot is kept. */
export const RECONNECT = {
  bodySeconds: 8,
  slotSeconds: 90,
} as const;

export type Team = 'attackers' | 'defenders' | 'none';
export type GameMode = 'bomb' | 'deathmatch';
export type MapId = 'industrial' | 'desert';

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
  Use: 1 << 10,
  Slot1: 1 << 11,
  Slot2: 1 << 12,
  Slot3: 1 << 13,
  Drop: 1 << 14,
} as const;
