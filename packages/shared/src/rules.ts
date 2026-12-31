import { BombState, CRATE, IMPOSTOR, Phase, ROUND, type GameMode, type Team } from './constants.ts';
import type { LoadedMap } from './maps/index.ts';
import { siteAt } from './maps/index.ts';
import type { BombSnap, GunItem, WorldItems } from './protocol.ts';
import { eyeHeight, type PlayerSim } from './sim.ts';
import { isSecondary } from './weapons.ts';
import type { CollisionWorld } from './world.ts';

/** What the match phase allows. Used by the server and, for prediction, by the client. */
export function phaseAllows(phase: Phase, mode: GameMode): { canMove: boolean; canShoot: boolean } {
  // Before an Impostor round everyone spreads out over the map, but nobody can be hurt yet.
  if (phase === Phase.Freeze && mode === 'impostor') return { canMove: true, canShoot: false };
  const ok = phase !== Phase.Freeze && phase !== Phase.MatchEnd;
  return { canMove: ok, canShoot: ok };
}

/** Whether something on the floor is within sight of the eye or the chest: arms do not go through walls. */
export function canReach(rays: CollisionWorld, s: PlayerSim, o: { x: number; y: number; z: number }): boolean {
  const at = { x: o.x, y: o.y + 0.2, z: o.z };
  return rays.clear({ x: s.x, y: s.y + eyeHeight(s.crouch), z: s.z }, at) || rays.clear({ x: s.x, y: s.y + 0.9, z: s.z }, at);
}

export type Interaction = { kind: 'crate'; id: number } | { kind: 'body'; id: number } | { kind: 'gun'; id: number };

/**
 * What the Use key would do here besides planting and defusing: open a crate, inspect a body or swap for a gun on the
 * floor, in that order. The client shows it as a prompt and the server carries it out, so both ask this function.
 */
export function interactionAt(rays: CollisionWorld, s: PlayerSim, items: WorldItems, tick: number): Interaction | null {
  const near = (o: { x: number; y: number; z: number }, range: number): number => {
    const d = Math.hypot(s.x - o.x, s.z - o.z);
    return d < range && Math.abs(s.y - o.y) < 1.5 && canReach(rays, s, o) ? d : Infinity;
  };
  const closest = <T extends { x: number; y: number; z: number }>(list: T[], range: number): T | null => {
    let best: T | null = null, d = Infinity;
    for (const o of list) { const n = near(o, range); if (n < d) { d = n; best = o; } }
    return best;
  };
  const crate = closest(items.crates.filter((c) => tick >= c.land), CRATE.range);
  if (crate) return { kind: 'crate', id: crate.id };
  const body = closest(items.bodies.filter((b) => !b.found), IMPOSTOR.inspectRange);
  if (body) return { kind: 'body', id: body.id };
  // The same gun is no use unless ours has nothing left in it.
  const useful = (w: GunItem['w']): boolean => {
    const k = isSecondary(w) ? 1 : 0;
    return w !== (k ? s.secondary : s.primary) || s.mag[k] + s.reserve[k] === 0;
  };
  const gun = closest(items.guns.filter((g) => useful(g.w)), ROUND.pickupRange + 0.3);
  return gun ? { kind: 'gun', id: gun.id } : null;
}

/** The bomb interaction available to a player right now, if any. */
export function bombAction(
  map: LoadedMap, team: Team, idx: number, s: PlayerSim, bomb: BombSnap, phase: Phase,
): 'plant' | 'defuse' | null {
  if (!s.grounded) return null;
  if (team === 'attackers' && bomb.state === BombState.Carried && bomb.carrier === idx && phase === Phase.Live) {
    return siteAt(map.def, s.x, s.y, s.z) ? 'plant' : null;
  }
  if (team === 'defenders' && bomb.state === BombState.Planted && phase === Phase.Planted) {
    const d = Math.hypot(s.x - bomb.x, s.z - bomb.z);
    return d < ROUND.defuseRange && Math.abs(s.y - bomb.y) < 1.6 ? 'defuse' : null;
  }
  return null;
}

export const enemyTeam = (t: Team): Team => (t === 'attackers' ? 'defenders' : t === 'defenders' ? 'attackers' : 'none');
