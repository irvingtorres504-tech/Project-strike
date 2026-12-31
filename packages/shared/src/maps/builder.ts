import type { MapId } from '../constants.ts';
import type { AABB } from '../world.ts';

/** Surface materials. The client owns how each one looks; sounds key off the same names. */
export type Mat =
  | 'concrete' | 'asphalt' | 'brick' | 'corrugated' | 'steel' | 'grate' | 'wood' | 'crate'
  | 'containerRed' | 'containerBlue' | 'containerGreen' | 'containerYellow'
  | 'plaster' | 'plasterDark' | 'sand' | 'sandstone' | 'tile' | 'hazard' | 'rust' | 'olive' | 'canvas' | 'rubber' | 'glow' | 'glass';

export interface MapBox extends AABB {
  mat: Mat;
  /** Material of the four vertical faces when it differs from the top. */
  side?: Mat;
  /** Stretch the texture once over each face instead of tiling it in world space. */
  fit?: boolean;
  /** Invisible collider whose visuals are drawn by a prop. */
  hidden?: boolean;
  /** Blocks movement only: bullets, sight and light pass through. */
  clip?: boolean;
}

/** Visual objects. Their collision, when any, is added as hidden boxes by the builder. */
export type Prop =
  | { kind: 'container'; x: number; y: number; z: number; axis: 'x' | 'z'; mat: Mat }
  | { kind: 'barrel'; x: number; y: number; z: number; mat: Mat }
  | { kind: 'truck'; x: number; z: number; axis: 'x' | 'z'; mat: Mat; dir: 1 | -1 }
  | { kind: 'tank'; x: number; y: number; z: number; r: number; h: number; mat: Mat }
  | { kind: 'sandbags'; x0: number; z0: number; x1: number; z1: number; h: number }
  | { kind: 'barrier'; x: number; z: number; axis: 'x' | 'z' }
  | { kind: 'lamp'; x: number; y: number; z: number }
  | { kind: 'pipe'; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; r: number; mat: Mat }
  | { kind: 'sign'; x: number; y: number; z: number; face: 'n' | 's' | 'e' | 'w' | 'up'; text: string; size: number; tone: 'paint' | 'hazard' | 'dark' }
  | { kind: 'rail'; x0: number; z0: number; x1: number; z1: number; y: number }
  | { kind: 'dish'; x: number; y: number; z: number }
  | { kind: 'drone'; x: number; z: number }
  | { kind: 'rack'; x0: number; z0: number; x1: number; z1: number; h: number }
  | { kind: 'rock'; x: number; z: number; s: number; h: number; seed: number }
  | { kind: 'tarp'; x0: number; z0: number; x1: number; z1: number; y: number }
  /** Scenery outside the playable area: never collides and never occludes. */
  | { kind: 'backdrop'; x: number; y: number; z: number; sx: number; sy: number; sz: number; mat: Mat }
  | { kind: 'stack'; x: number; z: number; r: number; h: number };

export interface MapLight { x: number; y: number; z: number; color: [number, number, number]; power: number }
export interface Spawn { x: number; y: number; z: number; yaw: number }
export interface Zone { x0: number; z0: number; x1: number; z1: number; y0: number; y1: number }

export interface Hotspot extends Zone { name: string }

export interface MapDef {
  id: MapId;
  name: string;
  tagline: string;
  size: { x: number; z: number };
  boxes: MapBox[];
  props: Prop[];
  lights: MapLight[];
  spawns: { attackers: Spawn[]; defenders: Spawn[]; deathmatch: Spawn[] };
  sites: { A: Zone; B: Zone };
  /** Zones Hotspot mode moves between, in order. Consecutive ones should be far apart. */
  hotspots: Hotspot[];
  /** Where supply crates may land: open to the sky, on ground anyone can walk to. */
  crates: { x: number; y: number; z: number }[];
  /** Named areas for the HUD location readout, the most specific first. With `y1`, only below that height. */
  areas: { name: string; x0: number; z0: number; x1: number; z1: number; y1?: number }[];
  sky: {
    sun: [number, number, number];
    sunColor: string; sunIntensity: number;
    zenith: string; horizon: string; ground: string;
    ambient: string; ambientIntensity: number;
    fog: string; fogDensity: number;
    exposure: number;
  };
  /** Camera path for the menu backdrop. */
  flyover: { from: [number, number, number]; to: [number, number, number]; look: [number, number, number] }[];
}

/** An opening in a wall: a span along the wall and a vertical range. */
export interface Opening { a: number; b: number; bottom?: number; top: number }

/** A hole in a facade: a span along the wall between two absolute heights. */
export interface Hole { a: number; b: number; lo: number; hi: number }

export const T = 0.4;

export class MapBuilder {
  readonly boxes: MapBox[] = [];
  readonly props: Prop[] = [];
  readonly lights: MapLight[] = [];

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: Mat, opts: Partial<MapBox> = {}): void {
    this.boxes.push({ x0, y0, z0, x1, y1, z1, mat, ...opts });
  }

  /** Wall running along X, centred on `z`. */
  wallX(z: number, x0: number, x1: number, h: number, mat: Mat, openings: Opening[] = [], y = 0, t = T): void {
    this.wall(x0, x1, y, h, openings, (a, b, y0, y1) => {
      // Reach into the walls met at both ends so corners close without coplanar faces.
      const reach = t / 2 - 0.005;
      this.box(a === x0 ? a - reach : a, y0, z - t / 2, b === x1 ? b + reach : b, y1, z + t / 2, mat);
    });
  }

  /** Wall running along Z, centred on `x`. */
  wallZ(x: number, z0: number, z1: number, h: number, mat: Mat, openings: Opening[] = [], y = 0, t = T): void {
    this.wall(z0, z1, y, h, openings, (a, b, y0, y1) => this.box(x - t / 2, y0, a, x + t / 2, y1, b, mat));
  }

  private wall(from: number, to: number, y: number, h: number, openings: Opening[],
    put: (a: number, b: number, y0: number, y1: number) => void): void {
    let at = from;
    for (const o of [...openings].sort((p, q) => p.a - q.a)) {
      if (o.a > at) put(at, o.a, y, y + h);
      const bottom = o.bottom ?? 0;
      if (bottom > 0) put(o.a, o.b, y, y + bottom);
      if (o.top < h) put(o.a, o.b, y + o.top, y + h);
      at = o.b;
    }
    if (at < to) put(at, to, y, y + h);
  }

  /**
   * One wall face with any number of holes, cut into as few boxes as possible. Works across several storeys at once.
   * Hole heights are absolute; a hole that reaches the top of the wall leaves a gap in it.
   */
  facade(axis: 'x' | 'z', at: number, from: number, to: number, y0: number, y1: number, mat: Mat, holes: Hole[] = [], t = T): void {
    const cut = (lo: number, hi: number, vals: number[]) => [...new Set([lo, hi, ...vals.filter((v) => v > lo && v < hi)])].sort((p, q) => p - q);
    const as = cut(from, to, holes.flatMap((h) => [h.a, h.b])), ys = cut(y0, y1, holes.flatMap((h) => [h.lo, h.hi]));
    const solid = (i: number, j: number): boolean => {
      const a = (as[i]! + as[i + 1]!) / 2, y = (ys[j]! + ys[j + 1]!) / 2;
      return !holes.some((h) => a > h.a && a < h.b && y > h.lo && y < h.hi);
    };
    /** Joins solid cells into runs along u, then equal runs that touch along v. */
    const merge = (n: number, v0: number, v1: number, full: (u: number, v: number) => boolean): [u0: number, u1: number, v0: number, v1: number][] => {
      const out: [number, number, number, number][] = [];
      for (let v = v0; v < v1; v++) for (let u = 0; u < n; u++) {
        if (!full(u, v)) continue;
        const start = u;
        while (u < n && full(u, v)) u++;
        const below = out.find((p) => p[0] === start && p[1] === u && p[3] === v);
        if (below) below[3] = v + 1; else out.push([start, u, v, v + 1]);
      }
      return out;
    };
    // Each range of heights is laid in courses or in piers, or split in two, whichever takes the fewest boxes.
    const n = as.length - 1, memo = new Map<number, Hole[]>();
    const best = (j0: number, j1: number): Hole[] => {
      const known = memo.get(j0 * 99 + j1);
      if (known) return known;
      const courses = merge(n, j0, j1, solid).map(([i0, i1, a, b]) => ({ a: as[i0]!, b: as[i1]!, lo: ys[a]!, hi: ys[b]! }));
      const piers = merge(j1 - j0, 0, n, (v, i) => solid(i, j0 + v)).map(([a, b, i0, i1]) => ({ a: as[i0]!, b: as[i1]!, lo: ys[j0 + a]!, hi: ys[j0 + b]! }));
      let pick = courses.length <= piers.length ? courses : piers;
      for (let k = j0 + 1; k < j1; k++) if (best(j0, k).length + best(k, j1).length < pick.length) pick = [...best(j0, k), ...best(k, j1)];
      memo.set(j0 * 99 + j1, pick);
      return pick;
    };
    const reach = t / 2 - 0.005;
    for (const p of best(0, ys.length - 1)) {
      if (axis === 'x') this.box(p.a === from ? p.a - reach : p.a, p.lo, at - t / 2, p.b === to ? p.b + reach : p.b, p.hi, at + t / 2, mat);
      else this.box(at - t / 2, p.lo, p.a, at + t / 2, p.hi, p.b, mat);
    }
  }
  /**
   * Straight stairs climbing from `y0` to `y1` between two points on an axis.
   * Each step is a solid box, so there is never a gap underneath.
   */
  stairs(axis: 'x' | 'z', from: number, to: number, side0: number, side1: number, y0: number, y1: number, mat: Mat, base = Math.min(y0, y1)): void {
    const steps = Math.ceil(Math.abs(y1 - y0) / 0.4 - 1e-6);
    const run = (to - from) / steps, rise = (y1 - y0) / steps;
    for (let i = 0; i < steps; i++) {
      const a = from + run * i, b = from + run * (i + 1);
      const top = y0 + rise * (i + (rise > 0 ? 1 : 0));
      const lo = Math.min(a, b), hi = Math.max(a, b);
      if (top <= base) continue;
      if (axis === 'x') this.box(lo, base, side0, hi, top, side1, mat);
      else this.box(side0, base, lo, side1, top, hi, mat);
    }
  }

  /** Ground slab with rectangular holes, split into the fewest row-merged boxes. */
  floor(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, mat: Mat, side: Mat,
    holes: { x0: number; z0: number; x1: number; z1: number }[] = []): void {
    const cut = (lo: number, hi: number, vals: number[]) =>
      [...new Set([lo, hi, ...vals.filter((v) => v > lo && v < hi)])].sort((a, b) => a - b);
    const xs = cut(x0, x1, holes.flatMap((h) => [h.x0, h.x1]));
    const zs = cut(z0, z1, holes.flatMap((h) => [h.z0, h.z1]));
    for (let r = 0; r + 1 < zs.length; r++) {
      const mz = (zs[r]! + zs[r + 1]!) / 2;
      let start: number | null = null;
      for (let c = 0; c < xs.length; c++) {
        const mx = c + 1 < xs.length ? (xs[c]! + xs[c + 1]!) / 2 : Infinity;
        const solid = c + 1 < xs.length && !holes.some((h) => mx > h.x0 && mx < h.x1 && mz > h.z0 && mz < h.z1);
        if (solid && start === null) start = xs[c]!;
        if (!solid && start !== null) {
          this.box(start, y0, zs[r]!, xs[c]!, y1, zs[r + 1]!, mat, { side });
          start = null;
        }
      }
    }
  }

  private collide(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: Mat): void {
    this.box(x0, y0, z0, x1, y1, z1, mat, { hidden: true });
  }

  crate(x: number, z: number, s = 1.1, y = 0): void {
    this.box(x - s / 2, y, z - s / 2, x + s / 2, y + s, z + s / 2, 'crate', { fit: true });
  }

  container(x: number, z: number, axis: 'x' | 'z', mat: Mat, y = 0): void {
    const [hx, hz] = axis === 'x' ? [3.03, 1.22] : [1.22, 3.03];
    this.collide(x - hx, y, z - hz, x + hx, y + 2.6, z + hz, 'steel');
    this.props.push({ kind: 'container', x, y, z, axis, mat });
  }

  barrel(x: number, z: number, mat: Mat, y = 0): void {
    this.collide(x - 0.28, y, z - 0.28, x + 0.28, y + 0.9, z + 0.28, 'steel');
    this.props.push({ kind: 'barrel', x, y, z, mat });
  }

  truck(x: number, z: number, axis: 'x' | 'z', mat: Mat, dir: 1 | -1 = 1): void {
    const put = (a0: number, y0: number, a1: number, y1: number, half: number) => {
      const lo = Math.min(a0 * dir, a1 * dir), hi = Math.max(a0 * dir, a1 * dir);
      if (axis === 'x') this.collide(x + lo, y0, z - half, x + hi, y1, z + half, 'steel');
      else this.collide(x - half, y0, z + lo, x + half, y1, z + hi, 'steel');
    };
    put(-3.6, 0, 1.5, 3.0, 1.2);
    put(1.7, 0, 3.6, 2.4, 1.15);
    put(1.5, 0.4, 1.7, 1.2, 0.8);
    this.props.push({ kind: 'truck', x, z, axis, mat, dir });
  }

  tank(x: number, z: number, r: number, h: number, mat: Mat, y = 0): void {
    // Two crossed boxes approximate the round body closely enough for movement and shots.
    const c = r * 0.72;
    this.collide(x - r, y, z - c, x + r, y + h, z + c, 'steel');
    this.collide(x - c, y, z - r, x + c, y + h, z + r, 'steel');
    this.props.push({ kind: 'tank', x, y, z, r, h, mat });
  }

  sandbags(x0: number, z0: number, x1: number, z1: number, h = 1.05): void {
    this.collide(x0, 0, z0, x1, h, z1, 'canvas');
    this.props.push({ kind: 'sandbags', x0, z0, x1, z1, h });
  }

  barrier(x: number, z: number, axis: 'x' | 'z'): void {
    const [hx, hz] = axis === 'x' ? [1.1, 0.3] : [0.3, 1.1];
    this.collide(x - hx, 0, z - hz, x + hx, 0.95, z + hz, 'concrete');
    this.props.push({ kind: 'barrier', x, z, axis });
  }

  rack(x0: number, z0: number, x1: number, z1: number, h = 3): void {
    this.collide(x0, 0, z0, x1, h, z1, 'steel');
    this.props.push({ kind: 'rack', x0, z0, x1, z1, h });
  }

  rock(x: number, z: number, s: number, h: number, seed = 1): void {
    this.collide(x - s * 0.8, 0, z - s * 0.8, x + s * 0.8, h * 0.86, z + s * 0.8, 'sandstone');
    this.props.push({ kind: 'rock', x, z, s, h, seed });
  }

  dish(x: number, z: number, y = 0): void {
    this.collide(x - 1.1, y, z - 1.1, x + 1.1, y + 1.5, z + 1.1, 'concrete');
    this.collide(x - 0.35, y + 1.5, z - 0.35, x + 0.35, y + 4, z + 0.35, 'steel');
    this.props.push({ kind: 'dish', x, y, z });
  }

  drone(x: number, z: number): void {
    this.collide(x - 3.2, 0.75, z - 0.5, x + 3.2, 1.7, z + 0.5, 'steel');
    this.collide(x - 0.7, 1.2, z - 4.2, x + 0.7, 1.45, z + 4.2, 'steel');
    this.props.push({ kind: 'drone', x, z });
  }

  /** Railing: a slim collider plus drawn posts and bars. */
  rail(x0: number, z0: number, x1: number, z1: number, y: number): void {
    const p = 0.05;
    this.collide(Math.min(x0, x1) - p, y, Math.min(z0, z1) - p, Math.max(x0, x1) + p, y + 1, Math.max(z0, z1) + p, 'steel');
    this.props.push({ kind: 'rail', x0, z0, x1, z1, y });
  }

  /** Camouflage net on poles: shade without collision. */
  tarp(x0: number, z0: number, x1: number, z1: number, y: number): void {
    this.props.push({ kind: 'tarp', x0, z0, x1, z1, y });
  }

  lamp(x: number, y: number, z: number, power = 9, color: [number, number, number] = [1, 0.82, 0.58]): void {
    this.lights.push({ x, y: y - 0.3, z, color, power });
    this.props.push({ kind: 'lamp', x, y, z });
  }

  pipe(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r = 0.09, mat: Mat = 'rust'): void {
    this.props.push({ kind: 'pipe', x0, y0, z0, x1, y1, z1, r, mat });
  }

  sign(x: number, y: number, z: number, face: 'n' | 's' | 'e' | 'w' | 'up', text: string, size = 1.4, tone: 'paint' | 'hazard' | 'dark' = 'paint'): void {
    this.props.push({ kind: 'sign', x, y, z, face, text, size, tone });
  }

  backdrop(x: number, y: number, z: number, sx: number, sy: number, sz: number, mat: Mat): void {
    this.props.push({ kind: 'backdrop', x, y, z, sx, sy, sz, mat });
  }

  /** Closed perimeter wall around a rectangle. */
  perimeter(x: number, z: number, h: number, mat: Mat): void {
    this.box(-x - 1, 0, -z - 1, x + 1, h, -z, mat);
    this.box(-x - 1, 0, z, x + 1, h, z + 1, mat);
    this.box(-x - 1, 0, -z, -x, h, z, mat);
    this.box(x, 0, -z, x + 1, h, z, mat);
    // Player clip above the walls keeps everyone inside, even three Updrafts from the highest roof.
    const clip = { hidden: true, clip: true };
    this.box(-x - 1, h, -z - 1, x + 1, h + 24, -z, mat, clip);
    this.box(-x - 1, h, z, x + 1, h + 24, z + 1, mat, clip);
    this.box(-x - 1, h, -z, -x, h + 24, z, mat, clip);
    this.box(x, h, -z, x + 1, h + 24, z, mat, clip);
  }
}

export const spawnRow = (x0: number, x1: number, zs: number[], perRow: number, yaw: number): Spawn[] =>
  zs.flatMap((z) => Array.from({ length: perRow }, (_, i) => ({
    x: x0 + ((x1 - x0) * i) / Math.max(1, perRow - 1), y: 0, z, yaw,
  })));
