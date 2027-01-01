import { CRATE, HOTSPOT, IMPOSTOR, ROUND, TICK_RATE } from '@strike/shared';

/** Timings and limits of a room. Tests and deployments may change any of them. */
export interface Rules {
  freezeSeconds: number;
  liveSeconds: number;
  bombSeconds: number;
  endSeconds: number;
  matchEndSeconds: number;
  warmupCountdownSeconds: number;
  plantSeconds: number;
  defuseSeconds: number;
  /** Overrides the room's deathmatch length when set. */
  dmSeconds?: number;
  /** Hotspot: how long a zone stays active, and how long a match may last. */
  zoneSeconds: number;
  hotspotSeconds: number;
  /** Impostor: time to spread out, then the round itself. */
  prepSeconds: number;
  impostorSeconds: number;
  impostorMinPlayers: number;
  /** Supply crates: the first one, then one every so often. */
  firstCrateSeconds: number;
  crateSeconds: number;
}

export const DEFAULT_RULES: Rules = {
  ...ROUND,
  zoneSeconds: HOTSPOT.moveSeconds, hotspotSeconds: HOTSPOT.limitMinutes * 60,
  prepSeconds: IMPOSTOR.prepSeconds, impostorSeconds: IMPOSTOR.liveSeconds, impostorMinPlayers: IMPOSTOR.minPlayers,
  firstCrateSeconds: CRATE.firstSeconds, crateSeconds: CRATE.everySeconds,
};

/** Seconds as whole ticks. */
export const secs = (s: number): number => Math.round(s * TICK_RATE);
/** Player index that stands for no one. */
export const NOBODY = 255;
/** Two decimals are plenty for a position on the wire. */
export const r2 = (v: number): number => Math.round(v * 100) / 100;
