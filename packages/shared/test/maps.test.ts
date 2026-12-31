import { describe, expect, it } from 'vitest';
import {
  areaAt, bodyHeight, loadMap, MAP_IDS, moveAxis, PLAYER, siteAt, type LoadedMap, type Vec3,
} from '../src/index.ts';

const R = PLAYER.radius;
const free = (m: LoadedMap, x: number, y: number, z: number): boolean =>
  !m.move.overlaps(x - R + 0.001, y + 0.001, z - R + 0.001, x + R - 0.001, y + PLAYER.height, z + R - 0.001);

/** Walk (never jump) outwards from a point using the real collision code. */
function flood(m: LoadedMap, start: Vec3): Map<string, Vec3> {
  const STEP = 0.5;
  const key = (p: Vec3) => `${Math.round(p.x / STEP)},${Math.round(p.z / STEP)},${Math.round(p.y / 0.8)}`;
  const seen = new Map([[key(start), start]]);
  const queue = [start];
  while (queue.length) {
    const p = queue.pop()!;
    for (const [dx, dz] of [[STEP, 0], [-STEP, 0], [0, STEP], [0, -STEP]] as const) {
      const q = { ...p };
      const h = bodyHeight(0);
      moveAxis(m.move, q, h, 'y', PLAYER.stepHeight);
      const mx = moveAxis(m.move, q, h, 'x', dx), mz = moveAxis(m.move, q, h, 'z', dz);
      if (Math.abs(mx - dx) > 0.02 || Math.abs(mz - dz) > 0.02) continue;
      moveAxis(m.move, q, h, 'y', -12);
      const k = key(q);
      if (!seen.has(k)) { seen.set(k, q); queue.push(q); }
    }
  }
  return seen;
}

describe.each(MAP_IDS)('map %s', (id) => {
  const m = loadMap(id);
  const all = [...m.def.spawns.attackers, ...m.def.spawns.defenders, ...m.def.spawns.deathmatch];

  it('has ten spawns per team and enough for deathmatch', () => {
    expect(m.def.spawns.attackers).toHaveLength(10);
    expect(m.def.spawns.defenders).toHaveLength(10);
    expect(m.def.spawns.deathmatch.length).toBeGreaterThanOrEqual(16);
  });

  it('has only well-formed boxes', () => {
    for (const b of m.def.boxes) {
      expect(b.x1, JSON.stringify(b)).toBeGreaterThan(b.x0);
      expect(b.y1, JSON.stringify(b)).toBeGreaterThan(b.y0);
      expect(b.z1, JSON.stringify(b)).toBeGreaterThan(b.z0);
    }
  });

  it('places every spawn in free space on solid ground', () => {
    for (const s of all) {
      expect(free(m, s.x, s.y, s.z), `spawn ${JSON.stringify(s)} is blocked`).toBe(true);
      const p = { x: s.x, y: s.y + 0.05, z: s.z };
      expect(moveAxis(m.move, p, 1.8, 'y', -1), `spawn ${JSON.stringify(s)} floats`).toBeGreaterThan(-0.12);
    }
  });

  it('connects both spawns, both sites and every deathmatch spawn on foot', () => {
    const reach = [...flood(m, { ...m.def.spawns.attackers[0]! }).values()];
    const near = (x: number, y: number, z: number) =>
      reach.some((p) => Math.abs(p.x - x) < 0.8 && Math.abs(p.z - z) < 0.8 && Math.abs(p.y - y) < 0.7);
    for (const s of all) expect(near(s.x, s.y, s.z), `unreachable ${JSON.stringify(s)}`).toBe(true);
    for (const site of ['A', 'B'] as const) {
      const area = reach.filter((p) => siteAt(m.def, p.x, p.y, p.z) === site).length * 0.25;
      expect(area, `plantable area of ${site}`).toBeGreaterThan(35);
    }
    for (const p of reach) expect(areaAt(m.def, p.x, p.y, p.z), `no area name at ${p.x}, ${p.z}`).not.toBe('');
    // Nobody walks out of the map.
    for (const p of reach) {
      expect(Math.abs(p.x)).toBeLessThan(m.def.size.x);
      expect(Math.abs(p.z)).toBeLessThan(m.def.size.z);
      expect(p.y).toBeGreaterThan(-5);
    }
  });

  it('keeps the two team spawns out of each other\'s sight', () => {
    for (const a of m.def.spawns.attackers) for (const d of m.def.spawns.defenders) {
      expect(m.rays.clear({ x: a.x, y: 1.64, z: a.z }, { x: d.x, y: 1.5, z: d.z }),
        `${JSON.stringify(a)} sees ${JSON.stringify(d)}`).toBe(false);
    }
  });
});
