import { eyeOf, type Spawn } from '@strike/shared';
import type { Player } from './player.ts';
import type { Room } from './room.ts';

/** Whether somebody standing at a spawn would be in plain view of this player. */
export const sees = (room: Room, q: Player, s: Spawn): boolean => room.map.rays.clear(eyeOf(q.sim), { x: s.x, y: s.y + 1.4, z: s.z });

export const distanceTo = (q: Player, s: Spawn): number => Math.hypot(q.sim.x - s.x, q.sim.z - s.z);

/** One of the team's own spawns, front rows first, where nobody is standing. */
export function baseSpawn(room: Room, p: Player): Spawn {
  const pool = room.map.def.spawns[p.team === 'attackers' ? 'attackers' : 'defenders'];
  const living = room.list().filter((q) => q !== p && q.alive);
  const open = pool.filter((s) => living.every((q) => distanceTo(q, s) > 0.9));
  const from = open.length ? open : pool;
  return from[Math.floor(Math.random() * Math.min(5, from.length))]!;
}

/** Far from everyone, and preferably out of sight. `shy` is how many metres of distance being seen by somebody is worth. */
export function farSpawn(room: Room, p: Player, shy = 18): Spawn {
  const living = room.list().filter((q) => q !== p && q.alive);
  const scored = room.map.def.spawns.deathmatch.map((s) => {
    let score = Math.random() * 4;
    let nearest = 40;
    for (const q of living) {
      nearest = Math.min(nearest, distanceTo(q, s));
      if (sees(room, q, s)) score -= shy;
    }
    return { s, score: score + nearest };
  }).sort((a, b) => b.score - a.score);
  return scored[Math.floor(Math.random() * Math.min(3, scored.length))]!.s;
}
