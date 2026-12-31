import { describe, expect, it } from 'vitest';
import {
  areaAt, bodyHeight, CRATE, inZone, loadMap, MAP_IDS, moveAxis, PLAYER, siteAt, type LoadedMap, type MapId, type Vec3,
} from '../src/index.ts';

const R = PLAYER.radius, STEP = 0.5;
const free = (m: LoadedMap, x: number, y: number, z: number): boolean =>
  !m.move.overlaps(x - R + 0.001, y + 0.001, z - R + 0.001, x + R - 0.001, y + PLAYER.height, z + R - 0.001);

/** Walk (never jump) outwards from a point using the real collision code. */
function flood(m: LoadedMap, start: Vec3): Vec3[] {
  // One number per half-metre cell and height band: maps with upper floors have tens of thousands of cells.
  const key = (p: Vec3) => (Math.round(p.x / STEP) + 500) * 1e6 + (Math.round(p.z / STEP) + 500) * 1e3 + Math.round(p.y / 0.8) + 100;
  const seen = new Map([[key(start), start]]);
  const queue = [start], h = bodyHeight(0);
  while (queue.length) {
    const p = queue.pop()!;
    for (const [dx, dz] of [[STEP, 0], [-STEP, 0], [0, STEP], [0, -STEP]] as const) {
      const q = { ...p };
      moveAxis(m.move, q, h, 'y', PLAYER.stepHeight);
      const mx = moveAxis(m.move, q, h, 'x', dx), mz = moveAxis(m.move, q, h, 'z', dz);
      if (Math.abs(mx - dx) > 0.02 || Math.abs(mz - dz) > 0.02) continue;
      moveAxis(m.move, q, h, 'y', -12);
      const k = key(q);
      if (!seen.has(k)) { seen.set(k, q); queue.push(q); }
    }
  }
  return [...seen.values()];
}

/** Everywhere a player can walk to from each team's spawn. */
const walked = new Map<MapId, { attackers: Vec3[]; defenders: Vec3[] }>();
function reachOf(m: LoadedMap): { attackers: Vec3[]; defenders: Vec3[] } {
  let r = walked.get(m.def.id);
  if (!r) {
    const from = (s: Vec3) => flood(m, { x: s.x, y: s.y, z: s.z });
    r = { attackers: from(m.def.spawns.attackers[0]!), defenders: from(m.def.spawns.defenders[0]!) };
    walked.set(m.def.id, r);
  }
  return r;
}
const near = (reach: Vec3[], p: Vec3): boolean =>
  reach.some((q) => Math.abs(q.x - p.x) < 0.8 && Math.abs(q.z - p.z) < 0.8 && Math.abs(q.y - p.y) < 0.7);
/** One position per cell of `size` metres and storey. */
const thin = (list: Vec3[], size: number): Vec3[] => {
  const cells = new Map<string, Vec3>();
  for (const p of list) { const k = `${Math.round(p.x / size)},${Math.round(p.z / size)},${Math.round(p.y / 1.5)}`; if (!cells.has(k)) cells.set(k, p); }
  return [...cells.values()];
};
const eye = (p: Vec3): Vec3 => ({ x: p.x, y: p.y + PLAYER.eye, z: p.z });
const openSky = (m: LoadedMap, p: Vec3): boolean => m.rays.raycast(eye(p), { x: 0, y: 1, z: 0 }, 60) === null;

describe.each(MAP_IDS)('map %s', (id) => {
  const m = loadMap(id);
  const all = [...m.def.spawns.attackers, ...m.def.spawns.defenders, ...m.def.spawns.deathmatch];

  it('has ten spawns per team and enough for deathmatch', () => {
    expect(m.def.spawns.attackers).toHaveLength(10);
    expect(m.def.spawns.defenders).toHaveLength(10);
    expect(m.def.spawns.deathmatch.length).toBeGreaterThanOrEqual(16);
  });

  it('has only well-formed boxes', () => {
    expect(m.def.boxes.filter((b) => !(b.x1 > b.x0 && b.y1 > b.y0 && b.z1 > b.z0))).toEqual([]);
  });

  it('places every spawn in free space on solid ground', () => {
    for (const s of all) {
      expect(free(m, s.x, s.y, s.z), `spawn ${JSON.stringify(s)} is blocked`).toBe(true);
      const p = { x: s.x, y: s.y + 0.05, z: s.z };
      expect(moveAxis(m.move, p, 1.8, 'y', -1), `spawn ${JSON.stringify(s)} floats`).toBeGreaterThan(-0.12);
    }
  });

  it('connects both spawns, both sites and every deathmatch spawn on foot', () => {
    const reach = reachOf(m).attackers;
    expect(all.filter((s) => !near(reach, s)), 'unreachable spawns').toEqual([]);
    for (const site of ['A', 'B'] as const) {
      const area = reach.filter((p) => siteAt(m.def, p.x, p.y, p.z) === site).length * STEP * STEP;
      expect(area, `plantable area of ${site}`).toBeGreaterThan(35);
    }
    expect(reach.filter((p) => areaAt(m.def, p.x, p.y, p.z) === ''), 'places without a name').toEqual([]);
    // Nobody walks out of the map.
    expect(reach.filter((p) => Math.abs(p.x) >= m.def.size.x || Math.abs(p.z) >= m.def.size.z || p.y <= -5), 'outside the map').toEqual([]);
  });

  it('keeps the two team spawns out of each other\'s sight', () => {
    for (const a of m.def.spawns.attackers) for (const d of m.def.spawns.defenders) {
      expect(m.rays.clear({ x: a.x, y: 1.64, z: a.z }, { x: d.x, y: 1.5, z: d.z }),
        `${JSON.stringify(a)} sees ${JSON.stringify(d)}`).toBe(false);
    }
  });

  it('has hotspots both teams can walk into from two sides, with room to stand', () => {
    const { hotspots, areas } = m.def;
    expect(hotspots.length).toBeGreaterThanOrEqual(4);
    expect(hotspots.length).toBeLessThanOrEqual(5);
    for (const h of hotspots) {
      expect(areas.map((a) => a.name), `${h.name} is not a place on the map`).toContain(h.name);
      for (const across of [h.x1 - h.x0, h.z1 - h.z0]) {
        expect(across, `size of ${h.name}`).toBeGreaterThanOrEqual(8);
        expect(across, `size of ${h.name}`).toBeLessThanOrEqual(11.5);
      }
      for (const reach of Object.values(reachOf(m))) {
        const inside = reach.filter((p) => inZone(h, p.x, p.y, p.z));
        expect(inside.length * STEP * STEP, `standable area of ${h.name}`).toBeGreaterThan(40);
        // A side counts as an entrance when somebody can step over it.
        const outside = reach.filter((p) => !inZone(h, p.x, p.y, p.z) && p.x > h.x0 - 1 && p.x < h.x1 + 1 && p.z > h.z0 - 1 && p.z < h.z1 + 1 && p.y > h.y0 && p.y < h.y1);
        const sides = new Set(outside.filter((p) => inside.some((q) => Math.abs(p.x - q.x) + Math.abs(p.z - q.z) < STEP + 0.1 && Math.abs(p.y - q.y) < 0.5))
          .map((p) => (p.x <= h.x0 ? 'west' : p.x >= h.x1 ? 'east' : p.z <= h.z0 ? 'north' : 'south')));
        expect(sides.size, `ways into ${h.name}`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('moves the hotspot far enough to make everybody run', () => {
    const c = m.def.hotspots.map((h) => ({ x: (h.x0 + h.x1) / 2, z: (h.z0 + h.z1) / 2, name: h.name }));
    c.forEach((a, i) => {
      const b = c[(i + 1) % c.length]!;
      expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.name} to ${b.name}`).toBeGreaterThanOrEqual(20);
    });
  });

  it('drops supply crates on open ground anybody can reach, away from the spawns', () => {
    const { crates, spawns } = m.def, S = 0.6;
    expect(crates.length).toBeGreaterThanOrEqual(5);
    expect(crates.length).toBeLessThanOrEqual(8);
    crates.forEach((c, i) => {
      const at = `crate spot ${JSON.stringify(c)}`;
      for (const reach of Object.values(reachOf(m))) expect(near(reach, c), `${at} is out of reach`).toBe(true);
      // Nothing in the way, neither where it stands nor on the way down.
      expect(m.move.overlaps(c.x - S, c.y + 0.02, c.z - S, c.x + S, c.y + CRATE.fallHeight, c.z + S), `${at} is covered`).toBe(false);
      expect(moveAxis(m.move, { x: c.x, y: c.y + 0.05, z: c.z }, 1, 'y', -1), `${at} floats`).toBeGreaterThan(-0.08);
      for (const s of [...spawns.attackers, ...spawns.defenders]) expect(Math.hypot(s.x - c.x, s.z - c.z), `${at} is in a team spawn`).toBeGreaterThan(10);
      for (const d of crates.slice(i + 1)) expect(Math.hypot(d.x - c.x, d.z - c.z), `${at} is next to another`).toBeGreaterThan(8);
    });
  });
});

describe('downtown', () => {
  const m = loadMap('downtown');
  const name = (p: Vec3): string => areaAt(m.def, p.x, p.y, p.z);
  /** Names of the buildings where at least `n` square metres of the given positions lie. */
  const buildings = (list: Vec3[], n: number): string[] => {
    const area = new Map<string, number>();
    for (const p of list) area.set(name(p), (area.get(name(p)) ?? 0) + STEP * STEP);
    return [...area].filter(([, a]) => a >= n).map(([k]) => k);
  };

  it('has at least 24 deathmatch spawns, some of them upstairs', () => {
    const { deathmatch } = m.def.spawns;
    expect(deathmatch.length).toBeGreaterThanOrEqual(24);
    expect(deathmatch.filter((s) => s.y > 3).length).toBeGreaterThanOrEqual(5);
  });

  it('has rooftops and upper floors that can be reached on foot', () => {
    const up = reachOf(m).attackers.filter((p) => p.y > 3);
    expect(buildings(up.filter((p) => p.y > 6 && openSky(m, p)), 40).length, 'rooftops').toBeGreaterThanOrEqual(3);
    expect(buildings(up.filter((p) => !openSky(m, p)), 30).length, 'buildings with an upper floor').toBeGreaterThanOrEqual(5);
  });

  it('has long lines of fire in more than one street', () => {
    const cells = thin(reachOf(m).attackers, 3), streets = new Set<string>();
    for (const [i, a] of cells.entries()) for (const b of cells.slice(i + 1)) {
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d >= 50 && name(a) === name(b) && !streets.has(name(a)) && m.rays.clear(eye(a), eye(b))) streets.add(name(a));
    }
    expect(streets.size, [...streets].join(', ')).toBeGreaterThanOrEqual(2);
  });

  it('never lets anybody upstairs look into a team spawn', () => {
    const seen: string[] = [];
    for (const p of thin(reachOf(m).attackers.filter((q) => q.y > 2), 1)) {
      for (const s of [...m.def.spawns.attackers, ...m.def.spawns.defenders]) for (const h of [0.5, 1.7]) {
        if (m.rays.clear(eye(p), { x: s.x, y: s.y + h, z: s.z })) seen.push(`${name(p)} ${p.x}, ${p.y}, ${p.z}`);
      }
    }
    expect(seen).toEqual([]);
  });
});
