import { BombState, Phase, ROUND, type Team } from './constants.ts';
import type { LoadedMap } from './maps/index.ts';
import { siteAt } from './maps/index.ts';
import type { BombSnap } from './protocol.ts';
import type { PlayerSim } from './sim.ts';

/** What the match phase allows. Used by the server and, for prediction, by the client. */
export function phaseAllows(phase: Phase): { canMove: boolean; canShoot: boolean } {
  const ok = phase !== Phase.Freeze && phase !== Phase.MatchEnd;
  return { canMove: ok, canShoot: ok };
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
