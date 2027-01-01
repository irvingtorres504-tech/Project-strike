import type { BombSnap, Cause, RosterEntry, Spawn, ZoneSnap } from '@strike/shared';
import type { Body } from './items.ts';
import type { Player } from './player.ts';

/** The rules of one game mode: how its matches run, who wins, and where players come back. */
export interface Mode {
  /** Once per tick, after everyone has moved and every blow has landed. Not called while results are up. */
  step(): void;
  /** Forget the match in progress. */
  reset(): void;
  /** Rounds or points that win a match under the room's current settings. */
  readonly target: number;
  spawnPoint(p: Player): Spawn;
  /** A player is gone from the field: killed, disconnected for good, or changing sides. */
  onDown?(p: Player): void;

  /* Classic Bomb */
  readonly bomb?: BombSnap;
  /** The Use key is held. Returns whether it works on the charge, which wins over anything else the key could do. */
  useCharge?(p: Player): boolean;
  /** Returns false when this player is not the one carrying the charge. */
  throwCharge?(p: Player): boolean;

  /* Hotspot */
  readonly zone?: ZoneSnap;

  /* Impostor */
  /** True while nobody may learn who killed whom, or that anyone died, except by seeing it. */
  readonly secret?: boolean;
  /** Reduce a roster entry to what `viewer` may know about `p`. */
  mask?(e: RosterEntry, p: Player, viewer: Player): void;
  /** Remind somebody who is back in the middle of a round which side they are on. */
  tellRole?(p: Player): void;
  onKill?(victim: Player, killer: Player | null, cause: Cause): void;
  inspect?(p: Player, body: Body): void;
}
