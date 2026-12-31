import { MapBuilder, spawnRow, type Hole, type MapDef, type Mat, type Spawn } from './builder.ts';

/** Storey height, floor thickness, pavement height, ground floor height inside buildings, and wall thickness. */
const F = 3.4, SLAB = 0.3, KERB = 0.15, G = 0.17, W = 0.3;
const L1 = F, L2 = F * 2, L3 = F * 3, L4 = F * 4;
/** Half the width of the back alley that crosses the map, and the building lines along the streets. */
const ALLEY = 1.6, FRONT = 14.4, ROW = 24, REAR = 31.4;

type Rect = { x0: number; z0: number; x1: number; z1: number };
type Axis = 'x' | 'z';
/** Windows of one storey, by the centre of each: open ones can be shot through, shut ones are dark panes. */
interface Storey { y: number; open?: number[]; shut?: number[]; w?: number; sill?: number; head?: number }

/** The vocabulary of a city on top of the plain builder. */
class City extends MapBuilder {
  /** Drawn but never solid: frames, panes, stripes and other things a finger deep. */
  trim(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: Mat): void {
    // Tall pieces are split because the renderer turns high backdrops into office blocks.
    const n = Math.ceil((y1 - y0) / 5.9), h = (y1 - y0) / n;
    for (let i = 0; i < n; i++) this.backdrop((x0 + x1) / 2, y0 + h * i, (z0 + z1) / 2, x1 - x0, h, z1 - z0, mat);
  }

  /** A trim panel on both faces of a wall. */
  private panel(axis: Axis, at: number, a: number, b: number, lo: number, hi: number, depth: number, mat: Mat): void {
    if (axis === 'x') this.trim(a, lo, at - depth, b, hi, at + depth, mat); else this.trim(at - depth, lo, a, at + depth, hi, b, mat);
  }

  /** Outer wall with its doors and windows. */
  front(axis: Axis, at: number, from: number, to: number, top: number, mat: Mat, storeys: Storey[], doors: Hole[] = [], frame: Mat = 'steel'): void {
    const holes = [...doors];
    for (const { y, open = [], shut = [], w = 1.6, sill = 0.95, head = 2.5 } of storeys) {
      for (const c of open) {
        holes.push({ a: c - w / 2, b: c + w / 2, lo: y + sill, hi: y + head });
        this.panel(axis, at, c - w / 2 - 0.1, c + w / 2 + 0.1, y + sill - 0.09, y + sill + 0.015, W / 2 + 0.07, 'concrete');
      }
      for (const c of shut) {
        this.panel(axis, at, c - w / 2 - 0.08, c + w / 2 + 0.08, y + sill - 0.08, y + head + 0.08, W / 2 + 0.03, frame);
        this.panel(axis, at, c - w / 2, c - 0.03, y + sill, y + head, W / 2 + 0.045, 'glass');
        this.panel(axis, at, c + 0.03, c + w / 2, y + sill, y + head, W / 2 + 0.045, 'glass');
      }
    }
    this.facade(axis, at, from, to, 0, top, mat, holes, W);
  }

  /** Floor of an upper storey between the centre lines of four outer walls. `y` is the walking surface. */
  deck(x0: number, z0: number, x1: number, z1: number, y: number, mat: Mat, holes: Rect[] = []): void {
    this.floor(x0 + 0.11, z0 + 0.11, x1 - 0.11, z1 - 0.11, y - SLAB, y, mat, mat, holes);
  }

  /** Ground floor finish inside a building. */
  finish(x0: number, z0: number, x1: number, z1: number, mat: Mat): void {
    this.box(x0 + 0.11, 0, z0 + 0.11, x1 - 0.11, G, z1 - 0.11, mat);
  }

  /**
   * Stairs up one storey. Returns the hole the floor above needs so nobody bumps their head, not even hanging halfway
   * over the edge of the steps: `free` names the sides without a wall ('n', 's', 'e', 'w'), where the hole is wider.
   */
  flight(axis: Axis, from: number, to: number, side0: number, side1: number, y0: number, y1: number, mat: Mat, free = '', open = false): Rect {
    const n = Math.ceil((y1 - y0) / 0.43), run = (to - from) / n, rise = (y1 - y0) / n;
    for (let i = 0; i < n; i++) {
      const a = Math.min(from + run * i, from + run * (i + 1)), b = a + Math.abs(run), top = y0 + rise * (i + 1);
      // Open stairs are treads hanging in the air, so there is room to walk underneath.
      const low = open ? top - rise - 0.04 : y0;
      if (axis === 'x') this.box(a, low, side0, b, top, side1, mat); else this.box(side0, low, a, side1, top, b, mat);
    }
    const start = from - 0.1 * Math.sign(to - from), a = Math.min(start, to), b = Math.max(start, to);
    const s0 = side0 - (/[nw]/.test(free) ? 0.4 : 0.05), s1 = side1 + (/[se]/.test(free) ? 0.4 : 0.05);
    return axis === 'x' ? { x0: a, x1: b, z0: s0, z1: s1 } : { z0: a, z1: b, x0: s0, x1: s1 };
  }

  /** Waist-high walls along the given sides of a stairwell, so nobody backs into it. */
  guard(h: Rect, sides: string, y: number, mat: Mat): void {
    const d = 0.14, e = sides.includes('e') ? d : 0, w = sides.includes('w') ? d : 0;
    if (sides.includes('n')) this.box(h.x0 - w, y, h.z0 - d, h.x1 + e, y + 1, h.z0, mat);
    if (sides.includes('s')) this.box(h.x0 - w, y, h.z1, h.x1 + e, y + 1, h.z1 + d, mat);
    if (e) this.box(h.x1, y, h.z0, h.x1 + d, y + 1, h.z1, mat);
    if (w) this.box(h.x0 - d, y, h.z0, h.x0, y + 1, h.z1, mat);
  }

  /** Railing that stops people but not bullets. */
  fence(x0: number, z0: number, x1: number, z1: number, y: number): void {
    this.box(Math.min(x0, x1) - 0.05, y, Math.min(z0, z1) - 0.05, Math.max(x0, x1) + 0.05, y + 1, Math.max(z0, z1) + 0.05, 'steel', { hidden: true, clip: true });
    this.props.push({ kind: 'rail', x0, z0, x1, z1, y });
  }

  /** Box in the frame of a vehicle: `a` along it, `c` across it. */
  private part(x: number, z: number, axis: Axis, a0: number, a1: number, c0: number, c1: number, y0: number, y1: number, mat: Mat, solid: boolean): void {
    const r: Rect = axis === 'x' ? { x0: x + a0, x1: x + a1, z0: z + c0, z1: z + c1 } : { x0: x + c0, x1: x + c1, z0: z + a0, z1: z + a1 };
    if (solid) this.box(r.x0, y0, r.z0, r.x1, y1, r.z1, mat, { hidden: true }); else this.trim(r.x0, y0, r.z0, r.x1, y1, r.z1, mat);
  }

  private wheels(x: number, z: number, axis: Axis, at: number[], half: number, r: number, y: number): void {
    for (const a of at) for (const s of [-1, 1]) {
      const c0 = s * (half - 0.26), c1 = s * (half + 0.02);
      if (axis === 'x') this.pipe(x + a, y + r, z + c0, x + a, y + r, z + c1, r, 'rubber'); else this.pipe(x + c0, y + r, z + a, x + c1, y + r, z + a, r, 'rubber');
    }
  }

  car(x: number, z: number, axis: Axis, mat: Mat, y = 0, dir: 1 | -1 = 1): void {
    const put = (a0: number, a1: number, half: number, y0: number, y1: number, m: Mat, solid = false) =>
      this.part(x, z, axis, Math.min(a0 * dir, a1 * dir), Math.max(a0 * dir, a1 * dir), -half, half, y + y0, y + y1, m, solid);
    put(-2.15, 2.15, 0.9, 0, 0.9, 'steel', true);
    put(-1.5, 0.75, 0.76, 0.9, 1.46, 'steel', true);
    put(-2.1, 2.1, 0.88, 0.28, 0.66, mat);
    put(-2.05, 2.0, 0.84, 0.66, 0.9, mat);
    put(-2.15, 2.15, 0.8, 0.3, 0.46, 'rubber');
    put(-1.5, 0.75, 0.74, 0.9, 1.36, 'glass');
    put(-1.3, 0.35, 0.72, 1.36, 1.44, mat);
    for (const a of [-1.52, -0.42, 0.62]) put(a, a + 0.1, 0.752, 0.9, 1.38, mat);
    for (const s of [-0.72, 0.42]) {
      this.part(x, z, axis, dir > 0 ? 2.0 : -2.12, dir > 0 ? 2.12 : -2.0, s, s + 0.3, y + 0.62, y + 0.76, 'glow', false);
      this.part(x, z, axis, dir > 0 ? -2.12 : 2.0, dir > 0 ? -2.0 : 2.12, s, s + 0.3, y + 0.62, y + 0.76, 'containerRed', false);
    }
    this.wheels(x, z, axis, [-1.35, 1.35], 0.88, 0.33, y);
  }

  bus(x: number, z: number, axis: Axis, mat: Mat): void {
    const put = (a0: number, a1: number, half: number, y0: number, y1: number, m: Mat, solid = false) => this.part(x, z, axis, a0, a1, -half, half, y0, y1, m, solid);
    put(-5.2, 5.2, 1.25, 0, 3.05, 'steel', true);
    put(-5.2, 5.2, 1.25, 0.36, 1.3, mat);
    put(-5.17, 5.17, 1.22, 1.3, 2.4, 'glass');
    put(-5.2, 5.2, 1.25, 2.4, 2.95, mat);
    put(-5.0, 5.0, 1.1, 2.95, 3.05, 'plaster');
    for (const a of [-5.2, -3.5, -1.8, -0.1, 1.6, 3.3, 5.08]) put(a, a + 0.12, 1.245, 1.3, 2.4, mat);
    put(-5.23, 5.23, 1.0, 0.5, 0.72, 'rubber');
    this.wheels(x, z, axis, [-3.3, 3.2], 1.25, 0.46, 0);
  }

  /** Concrete trough with a clipped hedge. */
  planter(x0: number, z0: number, x1: number, z1: number, y = KERB, h = 1.15): void {
    this.box(x0, y, z0, x1, y + 0.55, z1, 'concrete');
    this.box(x0 + 0.13, y + 0.55, z0 + 0.13, x1 - 0.13, y + h, z1 - 0.13, 'olive');
  }

  dumpster(x: number, z: number, axis: Axis, mat: Mat, y = 0): void {
    const [hx, hz] = axis === 'x' ? [1, 0.6] : [0.6, 1];
    this.box(x - hx, y, z - hz, x + hx, y + 1.25, z + hz, mat);
    this.trim(x - hx - 0.04, y + 1.25, z - hz - 0.04, x + hx + 0.04, y + 1.31, z + hz + 0.04, 'rubber');
  }

  /** Air conditioning unit on a roof. */
  vent(x0: number, z0: number, x1: number, z1: number, y: number, h = 1.2): void {
    this.box(x0, y, z0, x1, y + h, z1, 'steel');
    this.trim(x0 + 0.2, y + h, z0 + 0.2, x1 - 0.2, y + h + 0.05, z1 - 0.2, 'grate');
  }

  /** A big solid nobody enters, drawn coarsely because only its outside is ever seen. */
  mass(x0: number, z0: number, x1: number, z1: number, h: number, mat: Mat): void {
    this.box(x0, 0, z0, x1, h, z1, mat, { hidden: true });
    this.trim(x0, 0, z0, x1, h, z1, mat);
  }

  /** Framed windows on one face of a wall, `at` being the plane of that face. */
  panes(axis: Axis, at: number, centres: number[], y: number, w: number, h: number, frame: Mat = 'steel'): void {
    for (const c of centres) {
      if (axis === 'x') { this.trim(c - w / 2 - 0.08, y - 0.08, at - 0.03, c + w / 2 + 0.08, y + h + 0.08, at + 0.03, frame); this.trim(c - w / 2, y, at - 0.045, c + w / 2, y + h, at + 0.045, 'glass'); }
      else { this.trim(at - 0.03, y - 0.08, c - w / 2 - 0.08, at + 0.03, y + h + 0.08, c + w / 2 + 0.08, frame); this.trim(at - 0.045, y, c - w / 2, at + 0.045, y + h, c + w / 2, 'glass'); }
    }
  }

  sofa(x0: number, z0: number, x1: number, z1: number, y: number, back: 'n' | 's' | 'e' | 'w', mat: Mat = 'canvas'): void {
    this.box(x0, y, z0, x1, y + 0.8, z1, mat, { hidden: true });
    this.trim(x0, y, z0, x1, y + 0.42, z1, mat);
    const d = 0.24;
    if (back === 'n') this.trim(x0, y + 0.42, z0, x1, y + 0.82, z0 + d, mat); if (back === 's') this.trim(x0, y + 0.42, z1 - d, x1, y + 0.82, z1, mat);
    if (back === 'w') this.trim(x0, y + 0.42, z0, x0 + d, y + 0.82, z1, mat); if (back === 'e') this.trim(x1 - d, y + 0.42, z0, x1, y + 0.82, z1, mat);
    if (back === 'n' || back === 's') for (const x of [x0, x1 - 0.2]) this.trim(x, y + 0.42, z0 + 0.02, x + 0.2, y + 0.62, z1 - 0.02, mat);
    else for (const z of [z0, z1 - 0.2]) this.trim(x0 + 0.02, y + 0.42, z, x1 - 0.02, y + 0.62, z + 0.2, mat);
  }

  /** Bed with its head against the wall on one side. */
  bed(x0: number, z0: number, x1: number, z1: number, y: number, head: 'n' | 's' | 'e' | 'w'): void {
    this.box(x0, y, z0, x1, y + 0.6, z1, 'canvas', { hidden: true });
    this.trim(x0, y, z0, x1, y + 0.34, z1, 'wood'); this.trim(x0 + 0.05, y + 0.34, z0 + 0.05, x1 - 0.05, y + 0.6, z1 - 0.05, 'canvas');
    const along = head === 'n' || head === 's', near = head === 'n' || head === 'w', d = 0.5;
    const p = along ? [x0 + 0.2, near ? z0 + 0.12 : z1 - 0.12 - d, x1 - 0.2, near ? z0 + 0.12 + d : z1 - 0.12] : [near ? x0 + 0.12 : x1 - 0.12 - d, z0 + 0.2, near ? x0 + 0.12 + d : x1 - 0.12, z1 - 0.2];
    this.trim(p[0]!, y + 0.6, p[1]!, p[2]!, y + 0.72, p[3]!, 'plaster');
    const b = along ? [x0 - 0.05, near ? z0 - 0.04 : z1 - 0.04, x1 + 0.05, near ? z0 + 0.04 : z1 + 0.04] : [near ? x0 - 0.04 : x1 - 0.04, z0 - 0.05, near ? x0 + 0.04 : x1 + 0.04, z1 + 0.05];
    this.trim(b[0]!, y, b[1]!, b[2]!, y + 1.15, b[3]!, 'wood');
  }

  /** Desk with a dead screen and some paper on it. */
  desk(x0: number, z0: number, x1: number, z1: number, y: number): void {
    this.box(x0, y, z0, x1, y + 0.76, z1, 'wood');
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, long = x1 - x0 > z1 - z0;
    if (long) { this.trim(cx - 0.3, y + 0.86, cz - 0.03, cx + 0.3, y + 1.22, cz + 0.03, 'rubber'); this.trim(cx - 0.1, y + 0.76, cz - 0.08, cx + 0.1, y + 0.88, cz + 0.08, 'rubber'); this.trim(cx + 0.45, y + 0.76, cz - 0.15, cx + 0.68, y + 0.79, cz + 0.17, 'plaster'); }
    else { this.trim(cx - 0.03, y + 0.86, cz - 0.3, cx + 0.03, y + 1.22, cz + 0.3, 'rubber'); this.trim(cx - 0.08, y + 0.76, cz - 0.1, cx + 0.08, y + 0.88, cz + 0.1, 'rubber'); this.trim(cx - 0.15, y + 0.76, cz + 0.45, cx + 0.17, y + 0.79, cz + 0.68, 'plaster'); }
  }

  /** Tall cupboard whose shelves show on both long sides. */
  shelf(x0: number, z0: number, x1: number, z1: number, y: number, h: number): void {
    this.box(x0, y, z0, x1, y + h, z1, 'wood');
    const long = x1 - x0 > z1 - z0, a0 = (long ? x0 : z0) + 0.1, a1 = (long ? x1 : z1) - 0.1, mats: Mat[] = ['containerRed', 'crate', 'steel', 'containerBlue', 'plaster', 'containerGreen'];
    let k = Math.round(Math.abs(x0 * 7 + z0 * 3));
    for (let s = y + 0.12; s < y + h - 0.35; s += 0.5) {
      this.panel(long ? 'x' : 'z', long ? (z0 + z1) / 2 : (x0 + x1) / 2, a0, a1, s, s + 0.4, (long ? z1 - z0 : x1 - x0) / 2 + 0.005, 'rubber');
      for (let a = a0 + 0.05; a < a1 - 0.3; a += 0.42) this.panel(long ? 'x' : 'z', long ? (z0 + z1) / 2 : (x0 + x1) / 2, a, a + 0.32, s, s + 0.16 + (k % 4) * 0.05, (long ? z1 - z0 : x1 - x0) / 2 + 0.03, mats[k++ % mats.length]!);
    }
  }

  /** Picture or poster hung on a wall face. */
  poster(axis: Axis, at: number, c: number, y: number, w: number, h: number, mat: Mat): void {
    if (axis === 'x') { this.trim(c - w / 2 - 0.06, y - 0.06, at - 0.03, c + w / 2 + 0.06, y + h + 0.06, at + 0.03, 'rubber'); this.trim(c - w / 2, y, at - 0.04, c + w / 2, y + h, at + 0.04, mat); }
    else { this.trim(at - 0.03, y - 0.06, c - w / 2 - 0.06, at + 0.03, y + h + 0.06, c + w / 2 + 0.06, 'rubber'); this.trim(at - 0.04, y, c - w / 2, at + 0.04, y + h, c + w / 2, mat); }
  }

  /** Traffic light on a kerb, facing up and down the avenue. */
  signal(x: number, z: number): void {
    this.box(x - 0.07, 0, z - 0.07, x + 0.07, 3.7, z + 0.07, 'steel');
    this.trim(x - 0.19, 2.75, z - 0.17, x + 0.19, 3.75, z + 0.17, 'rubber');
    for (const [y, mat] of [[3.47, 'containerRed'], [3.17, 'containerYellow'], [2.87, 'containerGreen']] as const) this.trim(x - 0.1, y, z - 0.19, x + 0.1, y + 0.2, z + 0.19, mat);
  }

  /** Rolled-down shop shutter with a lintel. */
  shutter(axis: Axis, at: number, a: number, b: number, h: number, mat: Mat): void {
    this.panel(axis, at, a - 0.12, b + 0.12, KERB, h + 0.25, W / 2 + 0.03, 'steel');
    this.panel(axis, at, a, b, KERB, h, W / 2 + 0.05, mat);
  }

  /** Dashed or solid line of road paint. */
  stripe(axis: Axis, at: number, from: number, to: number, w: number, mat: Mat = 'plaster', dash = 0, y = 0): void {
    const step = dash || to - from;
    for (let a = from; a < to - 0.01; a += step * (dash ? 2 : 1)) {
      const b = Math.min(to, a + step);
      if (axis === 'x') this.trim(a, y, at - w / 2, b, y + 0.014, at + w / 2, mat); else this.trim(at - w / 2, y, a, at + w / 2, y + 0.014, b, mat);
    }
  }

  /** Zebra crossing over a street that runs along `axis`. */
  zebra(axis: Axis, at: number, from: number, to: number): void {
    for (let a = from + 0.35; a < to - 0.4; a += 1) {
      if (axis === 'x') this.trim(at - 1.3, 0, a, at + 1.3, 0.016, a + 0.5, 'plaster'); else this.trim(a, 0, at - 1.3, a + 0.5, 0.016, at + 1.3, 'plaster');
    }
  }

  /** Street lamp whose arm reaches over the road. */
  post(x: number, z: number, dx: number, dz: number): void {
    this.box(x - 0.09, 0, z - 0.09, x + 0.09, 5.4, z + 0.09, 'steel');
    this.trim(Math.min(x, x + dx) - 0.04, 5.32, Math.min(z, z + dz) - 0.04, Math.max(x, x + dx) + 0.04, 5.4, Math.max(z, z + dz) + 0.04, 'steel');
    this.lamp(x + dx, 5.36, z + dz, 5);
  }
}

/** Gap in the parapets on both sides of the back alley: with a run-up, the next roof is one jump away. */
const LEAP: Hole = { a: -35.2, b: -33.6, lo: L2 - 0.02, hi: L2 + 1 };

/* ---------------- North-west: parking garage, site B on the ground floor ---------------- */
function garage(m: City): void {
  const x0 = -39.5, x1 = -25, z0 = -FRONT, z1 = -ALLEY, top = L2 + 1;
  const slot = (a: number, b: number): Hole => ({ a, b, lo: L1 + 1, hi: L2 - 0.5 });
  m.finish(x0, z0, x1, z1, 'concrete');
  m.front('x', z0, x0, x1, top, 'concrete', [], [{ a: -35.2, b: -30.8, lo: 0, hi: 2.9 }, slot(-38.7, -34.7), slot(-33.9, -29.8)]);
  m.front('x', z1, x0, x1, top, 'concrete', [{ y: 0, open: [-36.4], w: 3.2, sill: 1.35 }], [{ a: -31.6, b: -29.2, lo: 0, hi: 2.6 }, slot(-38.7, -33), slot(-32.2, -25.9), LEAP]);
  m.front('z', x0, z0, z1, top, 'concrete', [], [{ a: -11, b: -7.4, lo: 0, hi: 2.9 }, slot(-13.6, -8.6), slot(-7.8, -2.4)]);
  m.front('z', x1, z0, z1, top, 'concrete', [], [{ a: -5.8, b: -4.2, lo: 0, hi: 2.5 }, slot(-6.8, -2.6), { a: -12.8, b: -11.2, lo: L2 - 0.02, hi: top }]);

  const up = m.flight('z', -8.2, -13.2, -26.9, -25.15, G, L1, 'concrete', 'w');
  const roof = m.flight('z', -12.9, -7.9, -29.3, -27.75, L1, L2, 'concrete', 'we');
  m.deck(x0, z0, x1, z1, L1, 'concrete', [up]);
  m.deck(x0, z0, x1, z1, L2, 'concrete', [roof]);
  m.guard(up, 's', L1, 'concrete'); m.guard(roof, 'nwe', L2, 'concrete');
  for (const x of [-34.6, -29.9]) m.box(x - 0.25, 0, -8.25, x + 0.25, L2 - 0.1, -7.75, 'concrete');
  for (const x of [-34.6, -29.9]) for (const y of [0.02, L1 + 0.02]) m.trim(x - 0.26, y + 0.6, -8.26, x + 0.26, y + 1, -7.74, 'hazard');

  // The ground floor: parked cars, a pay booth and the target area.
  m.car(-37.6, -4.2, 'z', 'olive', G);
  m.car(-37.3, -12.6, 'x', 'rust', G);
  m.box(-30.9, G, -4.6, -29.1, 1.15, -4.2, 'concrete');
  m.crate(-33.4, -5.2, 1.2, G); m.crate(-32.1, -5.3, 1, G); m.crate(-33, -5.2, 0.9, G + 1.2);
  m.barrel(-29.6, -13.8, 'containerBlue', G);
  m.stripe('z', -36.2, -6.4, -2, 0.12, 'plaster', 0, G); m.stripe('z', -33, -6.4, -2, 0.12, 'plaster', 0, G);
  for (const x of [-37.2, -32.2]) for (const z of [-11.4, -4.6]) m.lamp(x, L1 - SLAB, z, 9, [1, 0.88, 0.66]);
  m.lamp(-26, L1 - SLAB, -4.6, 6, [1, 0.88, 0.66]);

  m.car(-36.9, -11.8, 'x', 'plaster', L1);
  m.car(-32.4, -4, 'z', 'steel', L1);
  for (const x of [-38.6, -35.2, -30.4]) m.stripe('z', x, -6.4, -2, 0.12, 'plaster', 0, L1);
  m.crate(-26.1, -2.7, 1, L1);
  for (const x of [-36.6, -31]) m.lamp(x, L2 - SLAB, -8, 9, [1, 0.88, 0.66]);

  m.car(-37, -4.4, 'z', 'rust', L2);
  m.vent(-34.4, -12.6, -31.6, -10.8, L2, 1.3);
  m.vent(-32.6, -4.4, -30.8, -3, L2, 1.05);
  m.stripe('z', -35.4, -7, -2, 0.12, 'plaster', 0, L2); m.stripe('z', -38.7, -7, -2, 0.12, 'plaster', 0, L2);
  m.trim(x0 - 0.2, L2 + 1, z0 - 0.2, x1 + 0.2, L2 + 1.06, z0 + 0.2, 'hazard');

  // Across the alley to the hotel.
  m.box(-25.16, L2 - 0.2, -12.7, -22.34, L2 - 0.006, -11.3, 'grate', { side: 'hazard' });
  m.fence(-24.84, -12.75, -22.66, -12.75, L2); m.fence(-24.84, -11.25, -22.66, -11.25, L2);
}

/* ---------------- North, west of the avenue: hotel ---------------- */
function hotel(m: City): void {
  const x0 = -22.5, x1 = -9, z0 = -FRONT, z1 = -ALLEY, top = L4 + 0.8;
  m.finish(x0, z0, x1, z1, 'tile');
  m.front('z', x1, z0, z1, top, 'plaster', [
    { y: 0, shut: [-12, -4], w: 2.5, sill: 0.7, head: 2.7 }, { y: L1, open: [-12.4, -3.6], shut: [-8] },
    { y: L2, open: [-12.4, -3.6] }, { y: L3, shut: [-12.4, -8, -3.6] },
  ], [{ a: -9.7, b: -6.3, lo: 0, hi: 2.8 }, { a: -8.8, b: -7.2, lo: L2 - 0.02, hi: L2 + 2.4 }], 'wood');
  m.front('x', z0, x0, x1, top, 'plaster', [
    { y: 0, shut: [-20, -15.7, -11.4], w: 2.2 }, { y: L1, open: [-20.2, -11.4], shut: [-15.7] },
    { y: L2, open: [-20.2, -11.4], shut: [-15.7] }, { y: L3, shut: [-20.2, -15.7, -11.4] },
  ], [], 'wood');
  m.front('z', x0, z0, z1, top, 'plaster', [{ y: L1, shut: [-12] }, { y: L2, open: [-5.6] }, { y: L3, shut: [-12, -5.6] }],
    [{ a: -12.8, b: -11.2, lo: 0, hi: 2.5 }, { a: -12.8, b: -11.2, lo: L2 - 0.02, hi: L2 + 2.4 }], 'wood');
  m.front('x', z1, x0, x1, top, 'plaster', [
    { y: L1, open: [-13.6], shut: [-10.6] }, { y: L2, open: [-13.6] }, { y: L3, shut: [-20.2, -15.7, -11.4] },
  ], [{ a: -14.4, b: -12.8, lo: 0, hi: 2.5 }], 'wood');

  // Stairs in the south-west corner behind a wall.
  const up = m.flight('z', -8.6, -3.6, -22.35, -20.76, G, L1, 'wood', 'e');
  const up2 = m.flight('z', -3.8, -8.8, -20.34, -18.7, L1, L2, 'wood', 'w');
  m.deck(x0, z0, x1, z1, L1, 'wood', [up]);
  m.deck(x0, z0, x1, z1, L2, 'wood', [up2]);
  m.deck(x0, z0, x1, z1, L3, 'concrete');
  m.deck(x0, z0, x1, z1, L4, 'concrete');
  m.facade('z', -18.55, -8.8, z1, 0, L3 - SLAB, 'plasterDark', [{ a: -3.4, b: -1.9, lo: L1 - 0.02, hi: L1 + 2.4 }], W);
  m.guard(up, 'n', L1, 'plasterDark'); m.guard(up2, 'w', L2, 'plasterDark');

  // Lobby, reception and kitchen.
  m.facade('z', -17.2, z0, -10.4, 0, L1 - SLAB, 'plaster', [{ a: -12.7, b: -11.2, lo: 0, hi: 2.5 }], 0.2);
  m.box(-22.4, 0, -10.5, -17.1, L1 - SLAB, -10.3, 'plaster');
  m.box(-21.8, G, -14.2, -18.6, 1.1, -13.5, 'steel');
  m.box(-16.6, G, -7.2, -15.8, 1.2, -3.2, 'wood'); m.trim(-16.7, 1.2, -7.3, -15.7, 1.26, -3.1, 'containerRed');
  m.trim(-18.39, 0.9, -7, -18.33, 2.6, -3.4, 'wood');
  for (let i = 0; i < 9; i++) m.trim(-18.38, 1.1 + (i % 3) * 0.45, -6.6 + Math.floor(i / 3) * 1.1, -18.3, 1.35 + (i % 3) * 0.45, -5.8 + Math.floor(i / 3) * 1.1, 'rubber');
  m.trim(-14.4, G, -9.4, -9.3, G + 0.012, -6.6, 'containerRed');
  for (const z of [-11.3, -4.6]) m.box(-12.9, 0, z - 0.3, -12.3, L1 - SLAB, z + 0.3, 'sandstone');
  m.sofa(-12, -14.1, -9.8, -13.2, G, 'n'); m.sofa(-15.6, -13.8, -14.7, -11.6, G, 'w'); m.sofa(-10.2, -4.8, -9.3, -2.4, G, 'e');
  m.planter(-9.8, -6, -9.2, -5.2, G, 1.3); m.planter(-9.8, -10.9, -9.2, -10.1, G, 1.3);
  m.poster('z', -17.09, -13.6, 1.3, 0.9, 1.1, 'containerBlue'); m.poster('x', -14.24, -13.4, 1.2, 1.6, 1.1, 'olive');
  for (const x of [-15.4, -11]) for (const z of [-11.6, -4.6]) m.lamp(x, L1 - SLAB, z, 7, [1, 0.8, 0.55]);
  m.lamp(-20, L1 - SLAB, -9.4, 5, [1, 0.8, 0.55]); m.lamp(-20.4, L1 - SLAB, -12.4, 5, [0.86, 0.93, 1]);

  // Two floors of rooms along a corridor.
  const doors = [L1, L2].flatMap((y) => [[-13, -11.6], [-8.8, -7.3], [-4.6, -3.2]].map(([a, b]) => ({ a: a!, b: b!, lo: y - 0.02, hi: y + 2.5 })));
  m.facade('z', -16.7, z0, z1, L1 - 0.02, L3 - SLAB, 'plaster', doors, 0.2);
  for (const z of [-10.2, -5.8]) m.box(-16.65, L1 - 0.02, z - 0.1, -9.12, L3 - SLAB, z + 0.1, 'plaster');
  for (const y of [L1, L2]) {
    m.bed(-15.4, -14.2, -13.5, -12.1, y, 'n');
    m.box(-12.9, y, -10.95, -11.5, y + 2.1, -10.32, 'wood'); m.trim(-12.22, y + 0.1, -10.97, -12.18, y + 2, -10.9, 'rubber');
    m.bed(-11.4, -7.5, -9.25, -5.92, y, 'e');
    m.box(-16.5, y, -2.6, -15.9, y + 2.1, -1.78, 'wood');
    m.trim(-14.8, y, -9.4, -11.8, y + 0.012, -7.2, 'canvas'); m.trim(-17.9, y, -14, -17.2, y + 0.012, y === L1 ? -2 : -9, 'containerRed');
    m.poster('x', -10.09, -14.6, y + 1.3, 1.1, 0.8, 'olive'); m.poster('x', -5.69, -14.4, y + 1.3, 1.2, 0.8, 'containerBlue'); m.poster('z', -22.34, -9.9, y + 1.3, 1, 0.8, 'containerGreen');
    for (const z of [-12.2, -8, -3.7]) m.lamp(-13, y + F - SLAB, z, 8, [1, 0.82, 0.6]);
    m.lamp(-19, y + F - SLAB, -11.6, 7, [1, 0.82, 0.6]); m.lamp(-17.6, y + F - SLAB, -4.8, 5, [1, 0.82, 0.6]);
  }
  m.bed(-12.4, -3.4, -10.2, -1.85, L1, 'e');
  m.sofa(-22.2, -14.1, -21.3, -11.2, L1, 'w');

  // Balcony over the avenue, canopy over the door.
  m.box(-8.85, L2 - SLAB, -10.6, -7.5, L2 - 0.02, -5.4, 'concrete');
  m.fence(-7.55, -10.5, -7.55, -5.5, L2 - 0.02); m.fence(-8.8, -10.55, -7.6, -10.55, L2 - 0.02); m.fence(-8.8, -5.45, -7.6, -5.45, L2 - 0.02);
  m.box(-8.84, 2.95, -10.2, -7.2, 3.1, -5.8, 'containerRed');
  for (const z of [-10, -6]) m.trim(-7.46, 0, z - 0.06, -7.34, 2.95, z + 0.06, 'steel');
  for (const y of [L1, L2, L3]) {
    m.trim(x0 - 0.22, y - 0.22, z0 - 0.22, x1 + 0.22, y - 0.05, z0 - 0.1, 'sandstone');
    m.trim(x1 + 0.1, y - 0.22, z0 - 0.21, x1 + 0.22, y - 0.05, z1 + 0.21, 'sandstone');
  }
  m.trim(x0 - 0.3, L4 + 0.55, z0 - 0.3, x1 + 0.3, L4 + 0.86, z0 + 0.3, 'sandstone');
  m.trim(x1 - 0.3, L4 + 0.55, z0 - 0.29, x1 + 0.3, L4 + 0.86, z1 + 0.29, 'sandstone');
  m.trim(x0 - 0.3, L4 + 0.55, z1 - 0.3, x1 + 0.3, L4 + 0.86, z1 + 0.3, 'sandstone');
  m.trim(x0 - 0.3, L4 + 0.55, z0 - 0.29, x0 + 0.3, L4 + 0.86, z1 + 0.29, 'sandstone');
}

/* ---------------- South, west of the avenue: brick apartments with a roof to shoot from ---------------- */
function apartments(m: City): void {
  const x0 = -22.5, x1 = -9, z0 = ALLEY, z1 = FRONT, top = L3 + 1;
  m.finish(x0, z0, x1, z1, 'wood');
  m.front('x', z1, x0, x1, top, 'brick', [
    { y: 0, open: [-11.7], shut: [-16.4], sill: 1.2 }, { y: L1, open: [-16.4, -11.7], shut: [-20.4] }, { y: L2, open: [-20.4, -11.7], shut: [-16.4] },
  ], [{ a: -21.2, b: -19.6, lo: 0, hi: 2.5 }]);
  m.front('z', x1, z0, z1, top, 'brick', [
    { y: 0, shut: [4.8] }, { y: L1, open: [4.8, 11.8] }, { y: L2, open: [4.8, 11.8] },
  ], [{ a: 11, b: 12.6, lo: 0, hi: 2.6 }]);
  m.front('x', z0, x0, x1, top, 'brick', [{ y: L1, open: [-11.7], shut: [-16.4] }, { y: L2, open: [-11.7], shut: [-16.4] }],
    [{ a: -17.4, b: -15.9, lo: 0, hi: 2.5 }]);
  m.front('z', x0, z0, z1, top, 'brick', [{ y: L1, shut: [12] }],
    [{ a: 11.3, b: 12.8, lo: L2 - 0.02, hi: L2 + 2.4 }, { a: 9.3, b: 10.8, lo: L3 - 0.02, hi: top }]);

  const up = m.flight('z', 8.6, 3.6, -22.35, -20.76, G, L1, 'wood', 'e');
  const up2 = m.flight('z', 3.8, 8.8, -20.34, -18.7, L1, L2, 'wood', 'w');
  const roof = m.flight('z', 8.6, 3.6, -22.35, -20.76, L2, L3, 'wood', 'e');
  m.deck(x0, z0, x1, z1, L1, 'wood', [up]);
  m.deck(x0, z0, x1, z1, L2, 'wood', [up2]);
  m.deck(x0, z0, x1, z1, L3, 'concrete', [roof]);
  m.facade('z', -18.55, z0, 8.8, 0, L3 - SLAB, 'plaster', [{ a: 1.95, b: 3.4, lo: L1 - 0.02, hi: L1 + 2.4 }], W);
  m.guard(up, 's', L1, 'plaster');

  const level = [0, L1, L2], hall: Hole[] = level.flatMap((y) => [[-17.9, -16.4], [-11.6, -10.1]].map(([a, b]) => ({ a: a!, b: b!, lo: y - 0.02, hi: y + 2.5 })));
  m.facade('x', 8.7, -18.45, -9.1, 0, L3 - SLAB, 'plaster', hall, 0.2);
  const cross: Hole[] = level.flatMap((y) => [[3.2, 4.6], [10.6, 12.1]].map(([a, b]) => ({ a: a!, b: b!, lo: y - 0.02, hi: y + 2.5 })));
  m.facade('z', -14.4, z0, z1, 0, L3 - SLAB, 'plaster', cross, 0.2);

  // Café on the corner, a workshop behind it.
  m.box(-13.2, G, 10, -12.5, 1.2, 13.4, 'wood'); m.trim(-13.3, 1.2, 9.9, -12.4, 1.26, 13.5, 'tile'); m.shelf(-14.25, 12.3, -13.95, 14.1, G, 2);
  m.box(-13.8, G, 6.6, -11.8, 1.1, 7.5, 'steel'); m.shelf(-14.2, 5.2, -13.8, 6.5, G, 2.1); m.crate(-16, 13.4, 1.1, G);
  for (const y of [L1, L2]) {
    m.sofa(-14.2, 12.4, -13.3, 14.2, y, 'w');
    m.box(-10.2, y, 6.6, -9.2, y + 0.92, 8.5, 'plaster'); m.trim(-10.25, y + 0.92, 6.55, -9.16, y + 0.98, 8.55, 'tile'); m.trim(-9.9, y + 0.98, 7.2, -9.5, y + 1, 7.9, 'steel');
    m.shelf(-14.24, 5.2, -13.84, 7.4, y, 2);
    m.bed(-18.4, 12.3, -16.7, 14.2, y, 's');
    m.trim(-13.2, y, 10.2, -10.4, y + 0.012, 12.8, 'canvas');
    m.poster('x', 8.81, -13, y + 1.3, 1.2, 0.8, 'olive'); m.poster('z', -18.39, 6.4, y + 1.3, 0.9, 1, 'containerBlue');
    for (const [x, z] of [[-16.6, 5], [-11.6, 5], [-18.4, 11.6], [-11.6, 11.6]] as const) m.lamp(x, y + F - SLAB, z, 8, [1, 0.8, 0.56]);
  }
  m.box(-12.4, L1, 3, -11.2, L1 + 0.78, 4.4, 'wood'); m.box(-12.2, L2, 10.6, -11, L2 + 0.78, 11.8, 'wood');
  for (const [x, z] of [[-16.6, 5], [-11.6, 5], [-18.4, 11.6], [-11.2, 11.6]] as const) m.lamp(x, L1 - SLAB, z, 6, [1, 0.8, 0.56]);

  // Roof: stair housing, water tank, chimneys and vents.
  const h = L3 + 2.4;
  m.box(-22.64, top, 3.4, -22.36, h, 8.6, 'brick'); m.box(-20.35, L3, 3.4, -20.15, h, 9, 'brick'); m.box(-22.35, L3, 8.8, -20.36, h, 9, 'brick');
  m.box(-22.75, h, 3.3, -20.05, h + 0.2, 9.1, 'steel');
  m.lamp(-21.5, h, 5, 5);
  m.tank(-17.2, 5.2, 1.15, 2.6, 'wood', L3);
  m.box(-15.4, L3, 11.8, -14.4, L3 + 1.9, 12.8, 'brick'); m.box(-11.6, L3, 3.2, -10.6, L3 + 1.9, 4.2, 'brick');
  m.vent(-13, 7.6, -11.2, 9.2, L3, 1.2);
  m.vent(-19.6, 11.6, -18.2, 13, L3, 1);
  m.pipe(-14.9, L3 + 1.9, 12.3, -14.9, L3 + 2.4, 12.3, 0.16, 'rust'); m.pipe(-11.1, L3 + 1.9, 3.7, -11.1, L3 + 2.4, 3.7, 0.16, 'rust');
  for (const y of [L1, L2, L3 + 0.6]) {
    m.trim(x0 - 0.2, y - 0.2, z1 + 0.1, x1 + 0.2, y - 0.05, z1 + 0.2, 'concrete');
    m.trim(x1 + 0.1, y - 0.2, z0 - 0.19, x1 + 0.2, y - 0.05, z1 + 0.19, 'concrete');
  }
  // Drainpipes and an awning over the corner café.
  for (const x of [-14, -22.3]) m.trim(x - 0.06, 0, z1 + 0.16, x + 0.06, top, z1 + 0.28, 'steel');
  m.trim(x1 + 0.16, 0, 8.1, x1 + 0.28, top, 8.22, 'steel');
  m.box(x1 + 0.16, 2.72, 10.6, -7.7, 2.84, 13, 'containerGreen');
}

/* ---------------- South-west: market hall ---------------- */
function market(m: City): void {
  const x0 = -39.5, x1 = -25, z0 = ALLEY, z1 = FRONT, top = L2 + 1;
  m.finish(x0, z0, x1, z1, 'concrete');
  m.front('x', z1, x0, x1, top, 'corrugated', [{ y: 0, open: [-37.2], shut: [-27.4], w: 2 }, { y: L1, shut: [-37, -32.3, -27.6], w: 3.2, sill: 0.9, head: 2.2 }],
    [{ a: -34.8, b: -30, lo: 0, hi: 3.3 }], 'containerGreen');
  m.front('x', z0, x0, x1, top, 'corrugated', [{ y: L1, shut: [-37, -33.5], w: 2.4, sill: 0.9, head: 2.2 }], [{ a: -38.4, b: -36.8, lo: 0, hi: 2.5 }, LEAP], 'containerGreen');
  m.front('z', x0, z0, z1, top, 'corrugated', [{ y: L1, shut: [4.6, 11.4], w: 3.2, sill: 0.9, head: 2.2 }], [{ a: 7, b: 9.6, lo: 0, hi: 3 }], 'containerGreen');
  m.front('z', x1, z0, z1, top, 'corrugated', [{ y: L1, open: [5] }],
    [{ a: 9.6, b: 11.2, lo: 0, hi: 2.5 }, { a: 11.3, b: 12.8, lo: L2 - 0.02, hi: top }], 'containerGreen');

  // Gallery over the north-east corner, and from there out onto the roof.
  m.flight('x', -36.6, -31.6, 4.5, 6.2, G, L1, 'grate');
  m.box(-31.6, L1 - 0.2, z0 + 0.11, x1 - 0.11, L1, 6.25, 'grate', { side: 'hazard' });
  const roof = m.flight('x', -26, -31, 1.75, 3.45, L1, L2, 'grate', 's');
  m.deck(x0, z0, x1, z1, L2, 'steel', [roof]);
  m.fence(-31.55, 1.8, -31.55, 4.4, L1); m.fence(-31.5, 6.2, -25.2, 6.2, L1);
  for (const x of [-31.4, -25.5]) m.trim(x - 0.1, G, 5.99, x + 0.1, L1 - 0.2, 6.19, 'steel');
  m.box(-28.6, L1, 5, -27.4, L1 + 1.1, 5.9, 'crate', { fit: true });

  // Stalls: a counter under a striped canopy.
  for (const [x, z, mat] of [[-36.9, 11.6, 'containerRed'], [-32.4, 9.4, 'containerGreen'], [-28.2, 12.3, 'containerYellow'], [-28.1, 8.5, 'containerBlue']] as const) {
    m.box(x - 1.3, G, z - 0.5, x + 1.3, 1.1, z + 0.5, 'wood');
    m.box(x - 1.45, 2.3, z - 0.75, x + 1.45, 2.4, z + 0.75, mat);
    for (const s of [-1.25, 1.19]) m.trim(x + s, 1.1, z - 0.03, x + s + 0.06, 2.3, z + 0.03, 'steel');
    m.trim(x - 1.1, 1.1, z - 0.35, x - 0.2, 1.32, z + 0.35, 'crate'); m.trim(x + 0.1, 1.1, z - 0.3, x + 0.9, 1.28, z + 0.35, 'crate');
  }
  m.crate(-38.6, 13.4, 1.1, G); m.crate(-30.2, 4.9, 1.1, G); m.crate(-29, 4.8, 0.9, G); m.crate(-38.7, 3.4, 1.2, G);
  for (const [x, z] of [[-36.3, 4.6], [-36.3, 11], [-28.4, 11]] as const) m.lamp(x, L2 - SLAB, z, 12);
  m.lamp(-28.4, L1 - 0.2, 4.6, 6); m.lamp(-28.4, L2 - SLAB, 4.6, 7);
  for (const z of [6.4, 10.4]) m.box(x0 + 0.15, L2 - SLAB - 0.25, z - 0.1, x1 - 0.15, L2 - SLAB + 0.05, z + 0.1, 'steel');

  // Roof: skylights, machinery, and a steel stair over the alley to the higher roof next door.
  for (const x of [-37.8, -34.8]) { m.box(x - 1, L2, 9, x + 1, L2 + 0.7, 13, 'steel'); m.trim(x - 0.9, L2 + 0.7, 9.1, x + 0.9, L2 + 0.75, 12.9, 'glass'); }
  m.vent(-37.6, 3.4, -35, 5.4, L2, 1.4);
  m.vent(-29.4, 5.8, -27.6, 7.2, L2, 1.1);
  m.guard(roof, 'se', L2, 'corrugated');
  m.flight('x', -32.4, -27.4, 9.35, 10.75, L2, L3, 'grate', '', true);
  m.box(-27.4, L3 - 0.2, 9.35, -22.36, L3 - 0.006, 10.75, 'grate', { side: 'hazard' });
  m.trim(-25.4, L2, 9.4, -25.24, L3 - 0.2, 9.56, 'steel'); m.trim(-25.4, L2, 10.54, -25.24, L3 - 0.2, 10.7, 'steel');
  m.fence(-27.4, 9.35, -22.66, 9.35, L3); m.fence(-27.4, 10.75, -22.66, 10.75, L3);
  m.box(-25.16, L2 - 0.12, 11.4, -22.34, L2 - 0.006, 12.7, 'wood');
  m.trim(x0 - 0.2, top, z1 - 0.2, x1 + 0.2, top + 0.08, z1 + 0.2, 'containerGreen');
}

/* ---------------- North, east of the avenue: glass office tower ---------------- */
function tower(m: City): void {
  const x0 = 9, x1 = 22.5, z0 = -FRONT, z1 = -ALLEY, top = L4 + 1;
  const pane = { w: 1.86, sill: 0.95, head: 2.75 };
  m.finish(x0, z0, x1, z1, 'tile');
  m.front('z', x0, z0, z1, top, 'glass', [{ y: L1, open: [-11.2, -4.8], ...pane }, { y: L3, open: [-11.2, -4.8], ...pane }],
    [{ a: -10.05, b: -5.95, lo: 0, hi: 2.8 }]);
  m.front('z', x1, z0, z1, top, 'glass', [{ y: L1, open: [-4.8], ...pane }, { y: L2, open: [-4.8], ...pane }, { y: L3, open: [-4.8], ...pane }],
    [{ a: -7.85, b: -6.02, lo: 0, hi: 2.6 }]);
  m.front('x', z0, x0, x1, top, 'glass', [{ y: L1, open: [19.125], ...pane }, { y: L2, open: [12.375], ...pane }, { y: L3, open: [12.375, 19.125], ...pane }],
    [{ a: 11.4, b: 13.35, lo: 0, hi: 2.6 }]);
  m.front('x', z1, x0, x1, top, 'glass', [{ y: L3, open: [12.375], ...pane }],
    [{ a: 15.95, b: 17.8, lo: 0, hi: 2.6 }, { a: 18.3, b: 19.95, lo: L2 - 0.02, hi: L2 + 2.5 }]);
  // Steel grid over the glass.
  for (let i = 0; i <= 6; i++) {
    const z = z0 + ((z1 - z0) * i) / 6, x = x0 + ((x1 - x0) * i) / 6, lo = 2.95;
    const up = top - 0.04;
    m.trim(x0 - 0.24, i === 3 ? lo : 0, z - 0.05, x0 - 0.14, up, z + 0.05, 'steel'); m.trim(x1 + 0.14, 0, z - 0.05, x1 + 0.24, up, z + 0.05, 'steel');
    m.trim(x - 0.05, 0, z0 - 0.24, x + 0.05, up, z0 - 0.14, 'steel'); m.trim(x - 0.05, 0, z1 + 0.14, x + 0.05, up, z1 + 0.24, 'steel');
    if (i % 6 === 0) continue;
    // The same bars show inside.
    m.trim(x0 + 0.14, i === 3 ? L1 : G, z - 0.04, x0 + 0.2, L4 - SLAB, z + 0.04, 'steel'); m.trim(x1 - 0.2, G, z - 0.04, x1 - 0.14, L4 - SLAB, z + 0.04, 'steel');
    m.trim(x - 0.04, G, z0 + 0.14, x + 0.04, L4 - SLAB, z0 + 0.2, 'steel'); m.trim(x - 0.04, G, z1 - 0.2, x + 0.04, L4 - SLAB, z1 - 0.14, 'steel');
  }
  // Pale panelling under the windows, broken where there are doors.
  for (const y of [G, L1, L2, L3]) {
    const h = y + 0.92, ground = y === G;
    const run = (axis: Axis, at: number, spans: [number, number][]) => { for (const [a, b] of spans) if (axis === 'x') m.trim(a, y, at - 0.02, b, h, at + 0.02, 'plaster'); else m.trim(at - 0.02, y, a, at + 0.02, h, b, 'plaster'); };
    run('z', x0 + 0.15, ground ? [[z0 + 0.15, -10.1], [-5.9, z1 - 0.15]] : [[z0 + 0.15, z1 - 0.15]]);
    run('z', x1 - 0.15, ground ? [[z0 + 0.15, -7.9], [-5.95, z1 - 0.15]] : [[z0 + 0.15, z1 - 0.15]]);
    run('x', z0 + 0.15, ground ? [[x0 + 0.15, 11.35], [13.4, x1 - 0.15]] : [[x0 + 0.15, x1 - 0.15]]);
    run('x', z1 - 0.15, ground ? [[x0 + 0.15, 15.9], [17.85, x1 - 0.15]] : y === L2 ? [[x0 + 0.15, 18.25], [20, x1 - 0.15]] : [[x0 + 0.15, x1 - 0.15]]);
  }
  for (const [lo, hi] of [[2.95, L1 + 0.75], [L2 - 0.45, L2 - 0.03], [L2 + 0.02, L2 + 0.75], [L3 - 0.45, L3 + 0.75], [L4 - 0.45, L4 + 0.2], [top - 0.3, top + 0.05]] as const) {
    m.trim(x0 - 0.2, lo, z0 - 0.02, x0 - 0.14, hi, z1 + 0.02, 'steel'); m.trim(x1 + 0.14, lo, z0 - 0.02, x1 + 0.2, hi, z1 + 0.02, 'steel');
    m.trim(x0, lo, z0 - 0.2, x1, hi, z0 - 0.14, 'steel');
    // The bridge door interrupts the band on the alley side.
    if (lo > L2 && lo < L3 - 1) { m.trim(x0, lo, z1 + 0.14, 18.2, hi, z1 + 0.2, 'steel'); m.trim(20.05, lo, z1 + 0.14, x1, hi, z1 + 0.2, 'steel'); }
    else m.trim(x0, lo, z1 + 0.14, x1, hi, z1 + 0.2, 'steel');
  }

  // Core: stairs between two walls in the middle of every floor, and a second flight to the top.
  const up = m.flight('z', -4.6, -9.6, 14.15, 15.76, G, L1, 'concrete');
  const up2 = m.flight('z', -9.8, -4.8, 15.94, 17.55, L1, L2, 'concrete');
  const up3 = m.flight('z', -4.6, -9.6, 14.15, 15.76, L2, L3, 'concrete');
  const back = m.flight('z', -6.2, -11.2, 20.65, 22.35, L2, L3, 'grate', 'w');
  m.box(15.79, 0, -9.8, 15.91, L4 - SLAB, -4.6, 'concrete');
  m.deck(x0, z0, x1, z1, L1, 'tile', [up]);
  m.deck(x0, z0, x1, z1, L2, 'tile', [up2]);
  m.deck(x0, z0, x1, z1, L3, 'tile', [up3, back]);
  m.deck(x0, z0, x1, z1, L4, 'concrete');
  m.box(13.9, 0, -9.8, 14.09, L4 - SLAB, -4.6, 'concrete'); m.box(17.61, 0, -9.8, 17.8, L4 - SLAB, -4.6, 'concrete');
  m.guard(up, 's', L1, 'steel'); m.guard(up2, 'n', L2, 'steel'); m.guard(up3, 's', L3, 'steel'); m.guard(back, 'sw', L3, 'steel');

  // Lobby.
  m.box(11.9, G, -9.6, 12.7, 1.2, -6.2, 'wood'); m.trim(11.8, 1.2, -9.7, 12.8, 1.26, -6.1, 'steel'); m.trim(13.84, 0.9, -9.4, 13.9, 2.6, -5, 'wood');
  m.sofa(9.7, -2.8, 12, -1.9, G, 's'); m.sofa(14.6, -14.1, 17, -13.2, G, 'n'); m.planter(9.4, -11.4, 10, -10.4, G, 1.3); m.planter(9.4, -5.7, 10, -4.7, G, 1.3);
  m.facade('x', -10.6, 17.8, x1, 0, L1 - SLAB, 'plaster', [{ a: 18.4, b: 19.9, lo: 0, hi: 2.5 }], 0.2);
  m.box(20.6, G, -4.4, 22.2, 1.2, -3.4, 'steel');
  // Two floors of cubicles and meeting rooms.
  for (const y of [L1, L2]) {
    m.facade('x', -9.9, x0, 13.9, y - 0.02, y + F - SLAB, 'plaster', [{ a: 12.1, b: 13.6, lo: y - 0.02, hi: y + 2.4 }], 0.2);
    m.box(11.4, y, -8.6, 11.52, y + 1.45, -3.4, 'canvas');
    m.desk(10.4, -8.3, 11.3, -6.5, y); m.desk(10.4, -4.9, 11.3, -3.5, y);
    m.desk(10.6, -12.9, 12.6, -11.8, y); m.poster('x', -9.99, 10.9, y + 1.1, 1.8, 1.2, 'containerBlue');
  }
  m.box(18.9, L1, -8.6, 19.02, L1 + 1.45, -3.6, 'canvas'); m.desk(19.2, -7.8, 20.1, -6, L1); m.desk(19.2, -5.2, 20.1, -3.7, L1);
  m.box(18.4, L1, -12.4, 20, L1 + 1.2, -11.6, 'steel');
  m.box(18.3, L2, -13.9, 18.9, L2 + 2, -12, 'steel');
  // Top floor: moved out in a hurry.
  m.crate(10.3, -8, 1.1, L3); m.crate(11.4, -7.8, 0.9, L3); m.box(16.4, L3, -13.2, 17, L3 + 1.9, -11.2, 'steel'); m.box(9.9, L3, -2.7, 11.1, L3 + 0.8, -1.9, 'wood');
  m.box(18.6, L3, -4.9, 20.2, L3 + 1.1, -4.3, 'steel');
  for (const y of [0, L1, L2, L3]) for (const [x, z] of [[11.4, -12.2], [11.4, -5.6], [20.2, -12.2], [20.2, -5]] as const) m.lamp(x, y + F - SLAB, z, 9, [0.88, 0.94, 1]);
  m.lamp(16, L1 - SLAB, -2.8, 5, [0.86, 0.93, 1]);

  // Crown and canopy.
  m.box(10.6, L4, -12.8, 20.9, L4 + 3.6, -3.2, 'glass');
  m.trim(10.5, L4 + 3.4, -12.9, 21, L4 + 3.7, -3.1, 'steel');
  for (const x of [12.6, 14.7, 16.8, 18.9]) m.trim(x - 0.05, L4, -12.86, x + 0.05, L4 + 3.4, -3.14, 'steel');
  m.pipe(18, L4 + 3.6, -8, 18, L4 + 10, -8, 0.09, 'steel');
  m.box(7.4, 2.95, -10.6, 8.84, 3.1, -5.4, 'steel');

  // Gangway to the cinema roof.
  m.box(18.45, L2 - 0.2, -1.76, 19.8, L2 - 0.006, 1.76, 'grate', { side: 'hazard' });
  m.fence(18.42, -1.4, 18.42, 1.4, L2); m.fence(19.83, -1.4, 19.83, 1.4, L2);
}

/* ---------------- South, east of the avenue: cinema ---------------- */
function cinema(m: City): void {
  const x0 = 9, x1 = 22.5, z0 = ALLEY, z1 = FRONT, top = L2 + 1;
  m.finish(x0, z0, 14.4, z1, 'tile'); m.finish(14.4, z0, x1, z1, 'wood');
  m.front('z', x0, z0, z1, top, 'plasterDark', [{ y: 0, shut: [11.2], w: 2.6, sill: 0.6 }, { y: L1, open: [3.6, 12.3] }], [{ a: 4.2, b: 7.4, lo: 0, hi: 2.7 }]);
  m.front('x', z1, x0, x1, top, 'plasterDark', [{ y: L1, open: [10.7] }], [{ a: 9.9, b: 11.4, lo: 0, hi: 2.5 }]);
  m.front('z', x1, z0, z1, top, 'plasterDark', [], [{ a: 11.2, b: 12.8, lo: 0, hi: 2.5 }, { a: 10, b: 11.5, lo: L2 - 0.02, hi: top }]);
  m.front('x', z0, x0, x1, top, 'plasterDark', [{ y: L1, shut: [11] }], [{ a: 9.9, b: 11.4, lo: 0, hi: 2.5 }, { a: 18.3, b: 19.95, lo: L2 - 0.02, hi: top }]);

  // Foyer with the projection room above, and on up to the roof.
  const up = m.flight('z', 13.6, 8.8, 12.6, 14.25, G, L1, 'wood', 'w');
  const roof = m.flight('z', 7.8, 3, 12.6, 14.25, L1, L2, 'wood', 'w');
  m.deck(x0, z0, 14.4, z1, L1, 'wood', [up]);
  m.deck(x0, z0, x1, z1, L2, 'concrete', [roof]);
  m.facade('z', 14.4, z0, z1, 0, L2 - SLAB, 'plasterDark', [{ a: 3.2, b: 5, lo: 0, hi: 2.5 }, { a: 8, b: 8.7, lo: L1 + 1.1, hi: L1 + 1.9 }], W);
  m.guard(up, 'w', L1, 'plasterDark');
  m.box(10.9, G, 9, 11.8, 1.25, 12.4, 'containerRed'); m.box(9.3, L1, 7.2, 10.1, L1 + 1.2, 9, 'steel');
  m.box(9.3, G, 2, 9.6, 1.2, 3.4, 'glow');
  for (const y of [0, L1]) { m.lamp(11, y + F - SLAB, 5.6, 6, [1, 0.74, 0.5]); m.lamp(10.8, y + F - SLAB, 11, 6, [1, 0.74, 0.5]); }

  // Auditorium: a stage, a screen and three raked rows.
  m.box(15.2, G, z0 + 0.15, 21.4, 0.55, 3.3, 'wood');
  m.trim(15.5, 1, 1.75, 21.5, 5.4, 1.79, 'rubber'); m.trim(15.8, 1.3, 1.75, 21.2, 5.1, 1.82, 'plaster');
  m.box(14.55, 0, 6.8, 20.5, 0.52, 9.2, 'wood'); m.box(14.55, 0, 9.2, 20.5, 0.87, 11.6, 'wood'); m.box(14.55, 0, 11.6, 20.5, 1.22, 14.25, 'wood');
  for (const [z, y] of [[8.1, 0.52], [10.5, 0.87], [12.9, 1.22]] as const) {
    m.box(15.7, y, z, 19.2, y + 1.05, z + 0.55, 'containerRed', { hidden: true });
    m.trim(15.7, y, z, 19.2, y + 0.45, z + 0.55, 'containerRed'); m.trim(15.7, y + 0.45, z + 0.4, 19.2, y + 1.05, z + 0.55, 'containerRed');
    for (let x = 15.7; x < 19.3; x += 0.58) m.trim(x - 0.03, y, z - 0.03, x + 0.05, y + 0.66, z + 0.5, 'rubber');
  }
  for (const x of [15.25, 21.8]) m.trim(x - 0.3, 0.55, 1.8, x + 0.3, 2.6, 2.4, 'rubber');
  for (const z of [4.6, 11]) for (const x of [16.6, 20.6]) m.lamp(x, L2 - SLAB, z, 10, [1, 0.74, 0.5]);

  // Roof: stair housing, air conditioning, and a billboard frame facing the avenue.
  const h = L2 + 2.4;
  m.box(12.06, L2, 2.7, 12.2, h, 8.05, 'plasterDark'); m.box(14.31, L2, 2.7, 14.45, h, 8.05, 'plasterDark'); m.box(12.21, L2, 7.9, 14.3, h, 8.05, 'plasterDark');
  m.box(11.96, h, 2.6, 14.55, h + 0.18, 8.15, 'steel'); m.lamp(13.4, h, 4.6, 5);
  m.vent(16.4, 4.4, 19.2, 6.4, L2, 1.5); m.vent(16, 9.6, 17.6, 12.2, L2, 1.2); m.vent(20.4, 12, 21.8, 13.4, L2, 1);
  m.box(9.5, L2 + 0.9, 9.4, 9.7, L2 + 4, 13.9, 'steel');
  for (const z of [9.8, 11.65, 13.5]) m.trim(9.52, L2, z - 0.08, 9.68, L2 + 0.9, z + 0.08, 'steel');
  m.trim(9.42, L2 + 1.05, 9.55, 9.5, L2 + 3.85, 13.75, 'containerBlue');

  // Marquee.
  m.box(7.2, 3, 3.3, 8.84, 3.75, 8.3, 'containerRed'); m.box(7.35, 2.94, 3.45, 8.8, 3, 8.15, 'glow');
  for (const z of [2.2, 9.2]) m.trim(8.7, 0, z - 0.25, 8.85, top, z + 0.25, 'containerRed');
  for (const y of [L1 - 0.05, L2 + 0.4]) { m.trim(x0 - 0.22, y, z1 + 0.1, x1 + 0.22, y + 0.2, z1 + 0.22, 'containerRed'); m.trim(x1 + 0.1, y, z0 - 0.17, x1 + 0.22, y + 0.2, z1 + 0.21, 'containerRed'); }
  for (const x of [15.4, 18, 20.6]) { m.trim(x - 0.75, 0.9, z1 + 0.15, x + 0.75, 2.8, z1 + 0.2, 'steel'); m.trim(x - 0.65, 1, z1 + 0.15, x + 0.65, 2.7, z1 + 0.22, x === 18 ? 'containerYellow' : 'containerBlue'); }

  // A plank to the building site.
  m.box(22.34, L2 - 0.12, 10.1, 25.12, L2 - 0.006, 11.4, 'wood');
}

/* ---------------- South-east: half-built block ---------------- */
function site(m: City): void {
  const x0 = 25, x1 = 39.5, z0 = ALLEY, z1 = FRONT;
  m.box(x0, 0, z0, x1, KERB + 0.01, z1, 'concrete');
  const up = m.flight('x', 27.4, 32.4, 2.6, 4.2, KERB, L1, 'concrete', 'ns');
  const roof = m.flight('x', 36, 31, 12, 13.6, L1, L2, 'concrete', 'ns');
  m.floor(x0, z0, x1, z1, L1 - SLAB, L1, 'concrete', 'concrete', [up]);
  m.floor(x0, z0, x1, z1, L2 - SLAB, L2, 'concrete', 'concrete', [roof, { x0: 34.9, z0: 1, x1: 40, z1: 5.2 }]);
  for (const x of [25.4, 30, 34.65, 39.1]) for (const z of [2, 8, 14]) {
    const inner = z === 8 && (x === 30 || x === 34.65), corner = x === 39.1 && z === 2;
    const h = inner ? L2 - 0.05 : corner ? L1 + 1.3 : L2 + 1.5;
    m.box(x - 0.24, 0, z - 0.24, x + 0.24, h, z + 0.24, 'concrete');
    if (!inner) for (const [a, b] of [[-0.14, -0.14], [0.14, -0.14], [-0.14, 0.14], [0.14, 0.14]] as const) m.trim(x + a - 0.015, h, z + b - 0.015, x + a + 0.015, h + 0.7, z + b + 0.015, 'rust');
  }

  // Ground: hoarding on the street, cabin, cement and pallets.
  m.box(25.7, KERB, 14.25, 33.4, 2.4, 14.35, 'corrugated'); m.box(24.86, KERB, 2.3, 24.96, 2.4, 9.2, 'corrugated');
  m.trim(25.7, 2, 14.35, 33.4, 2.25, 14.37, 'hazard');
  m.container(28.2, 11.4, 'x', 'containerYellow', KERB);
  m.box(33.6, KERB, 6.6, 35.6, 1.2, 7.6, 'brick'); m.trim(33.8, 1.2, 6.7, 35, 1.42, 7.5, 'brick');
  m.sandbags(27, 6.6, 29.2, 7.3, 1.2);
  m.barrel(34.4, 12.9, 'rust', KERB); m.box(36.4, KERB, 11, 38.4, 1.3, 12.2, 'wood');
  m.crate(31.6, 5.4, 1.2, KERB); m.crate(38.6, 4.6, 1.1, KERB);
  m.lamp(27.8, L1 - SLAB, 5.4, 8); m.lamp(32.4, L1 - SLAB, 10.4, 8); m.lamp(36.8, L1 - SLAB, 5, 8);

  // First floor: brickwork going up around it.
  m.facade('x', 1.7, 25.65, 34.4, L1, L2 - SLAB, 'brick', [{ a: 26.4, b: 28.4, lo: L1 + 0.95, hi: L2 - 0.7 }, { a: 31, b: 33.4, lo: L1 + 0.95, hi: L2 }], 0.24);
  m.box(34.9, L1, 1.58, 38.85, L1 + 1, 1.82, 'brick');
  m.box(39.28, L1, 2.25, 39.52, L1 + 1, 7.75, 'brick'); m.box(39.28, L1, 8.25, 39.52, L1 + 1, 13.7, 'brick');
  m.facade('x', 14.3, 25.65, 30.6, L1, L2 - SLAB, 'brick', [{ a: 27.2, b: 29, lo: L1 + 0.95, hi: L2 - 0.7 }], 0.24);
  m.box(36.4, L1, 14.18, 38.85, L1 + 1, 14.42, 'brick');
  m.box(24.98, L1, 2.25, 25.22, L1 + 1.9, 7.75, 'brick');
  m.box(30.4, L1, 7.9, 34.4, L1 + 1.3, 8.1, 'brick');
  m.crate(27, 10.6, 1.1, L1); m.crate(28.2, 10.8, 0.9, L1); m.box(33.6, L1, 10, 35.2, L1 + 0.9, 11, 'brick');
  m.fence(27.3, 4.65, 32.3, 4.65, L1);
  m.lamp(29, L2 - SLAB, 6, 9); m.lamp(32.4, L2 - SLAB, 10, 9); m.lamp(37, L2 - SLAB, 9.6, 8);

  // Top slab: low walls, a store of materials and open sky.
  m.box(25.65, L2, 1.58, 29.75, L2 + 1, 1.82, 'concrete'); m.box(30.25, L2, 1.58, 34.4, L2 + 1, 1.82, 'concrete');
  m.box(24.98, L2, 2.25, 25.22, L2 + 1, 7.75, 'concrete');
  m.box(39.28, L2, 5.3, 39.52, L2 + 1, 7.75, 'concrete'); m.box(39.28, L2, 8.25, 39.52, L2 + 1, 13.75, 'concrete');
  m.box(25.65, L2, 14.18, 34.4, L2 + 1, 14.42, 'concrete'); m.box(34.9, L2, 14.18, 38.85, L2 + 1, 14.42, 'concrete');
  m.fence(34.95, 5.25, 39.1, 5.25, L2); m.fence(34.85, 2, 34.85, 5.2, L2);
  m.fence(31, 11.55, 36.1, 11.55, L2);
  m.box(31, L2, 6.4, 33, L2 + 1.2, 7.4, 'brick'); m.crate(28.2, 5.4, 1.2, L2); m.crate(27.1, 5.6, 1, L2);
  m.box(36.4, L2, 8.4, 37.4, L2 + 1.9, 10.4, 'containerBlue'); m.box(28.4, L2, 10, 30.4, L2 + 0.5, 11.6, 'wood');
}

/* ---------------- North-east: bank, and the square in front of it with site A ---------------- */
function bank(m: City): void {
  const x0 = 20, x1 = 39.5, z0 = -REAR, z1 = -ROW, top = L2 + 1.4;
  m.finish(x0, z0, x1, z1, 'tile');
  m.front('x', z1, x0, x1, top, 'sandstone', [{ y: 0, shut: [23.4, 36.4], w: 2.2, sill: 0.8, head: 2.9 }, { y: L1, open: [22.4, 25, 34.6, 37.2], w: 1.4, head: 2.6 }],
    [{ a: 28.2, b: 31.3, lo: 0, hi: 3 }]);
  m.front('x', z0, x0, x1, top, 'sandstone', [], [{ a: 36.4, b: 37.9, lo: 0, hi: 2.5 }, { a: 21.7, b: 23.2, lo: L1 - 0.02, hi: L1 + 2.4 }]);
  m.front('z', x0, z0, z1, top, 'sandstone', [{ y: L1, shut: [-27.7] }], [{ a: -29.7, b: -28.2, lo: 0, hi: 2.5 }]);
  m.front('z', x1, z0, z1, top, 'sandstone', [{ y: 0, shut: [-26] }, { y: L1, open: [-27.7] }]);
  const up = m.flight('x', 34.8, 29.8, z0 + 0.15, -29.6, G, L1, 'concrete', 's');
  m.deck(x0, z0, x1, z1, L1, 'wood', [up]);
  m.deck(x0, z0, x1, z1, L2, 'concrete');

  // Counters on the left, the vault on the right.
  m.box(21.6, G, -27.4, 26.8, 1.2, -26.7, 'wood'); m.trim(21.5, 1.2, -27.5, 26.9, 1.26, -26.6, 'steel'); m.trim(21.7, 1.5, -27.08, 26.7, 2.2, -27.02, 'glass');
  m.box(32.6, G, -28.4, 33.4, 1.2, -25.6, 'wood'); m.trim(32.5, 1.2, -28.5, 33.49, 1.26, -25.5, 'steel');
  m.trim(27, G, -27.6, 32.2, G + 0.012, -24.3, 'containerRed'); m.poster('x', -31.24, 25, 1.3, 2, 1.2, 'olive'); m.poster('x', -31.24, 28.2, 1.3, 1.4, 1.2, 'containerBlue');
  for (const z of [-27.6, -24.8]) m.trim(35.2, 0.5, z - 0.05, 35.27, 2.6, z + 0.05, 'hazard');
  m.facade('z', 35.4, -28.6, z1, 0, L1 - SLAB, 'steel', [{ a: -27, b: -25.4, lo: 0, hi: 2.5 }], W);
  m.box(35.26, 0, -28.75, 39.35, L1 - SLAB, -28.45, 'steel');
  m.box(37.9, G, -28.2, 39.2, 1.4, -26.8, 'wood'); m.trim(37.95, 1.4, -28.1, 39.1, 1.6, -26.9, 'containerYellow');
  for (const x of [26.4, 33.2]) m.box(x - 0.3, 0, -28.9, x + 0.3, L1 - SLAB, -28.3, 'sandstone');
  m.fence(30, -29.15, 34.9, -29.15, L1);
  m.facade('z', 29.6, -29.1, z1, L1 - 0.02, L2 - SLAB, 'plaster', [{ a: -27.6, b: -26, lo: L1 - 0.02, hi: L1 + 2.4 }], 0.2);
  m.desk(24, -27.6, 26.2, -26.6, L1); m.box(28.7, L1, -29, 29.4, L1 + 2, -27.9, 'steel');
  m.desk(32, -27, 34, -26, L1); m.shelf(20.2, -26.6, 20.6, -24.4, L1, 2.1); m.trim(22, L1, -28.4, 27.4, L1 + 0.012, -25.6, 'containerRed');
  m.box(38.4, L1, -30.8, 39.2, L1 + 1.9, -29.4, 'steel');
  for (const y of [0, L1]) { m.lamp(24, y + F - SLAB, -27.8, 7, [1, 0.84, 0.62]); m.lamp(31.4, y + F - SLAB, -26.8, 7, [1, 0.84, 0.62]); m.lamp(37.4, y + F - SLAB, -27, 6, [1, 0.84, 0.62]); }

  // Portico, and the fire stairs behind.
  m.box(26, 0, -23.85, 33.5, 0.32, -22.3, 'sandstone');
  for (const x of [26.7, 27.9, 31.6, 32.8]) m.box(x - 0.3, 0.32, -23.1, x + 0.3, 6.3, -22.5, 'sandstone');
  m.box(26, 6.3, -23.85, 33.5, 7.5, -22.3, 'sandstone'); m.trim(25.8, 7.5, -23.85, 33.7, 7.7, -22.1, 'concrete');
  m.flight('x', 28.4, 23.4, -33.2, -31.56, 0, L1, 'grate', '', true);
  m.box(21.4, L1 - 0.2, -33.2, 23.4, L1 - 0.006, -31.54, 'grate', { side: 'hazard' });
  m.fence(21.45, -33.15, 21.45, -31.6, L1); m.fence(21.5, -33.15, 23.4, -33.15, L1);
  m.trim(x0 - 0.3, top, z1 - 0.3, x1 + 0.3, top + 0.2, z1 + 0.3, 'concrete');
}

function square(m: City): void {
  m.box(22.65, -0.2, -16.2, 39.6, KERB, -1.7, 'sandstone');
  // Monument, planters, an armoured truck that never left and a kiosk.
  m.box(30.2, KERB, -11.2, 33, 0.55, -8.4, 'concrete'); m.box(30.8, 0.55, -10.6, 32.4, 1.7, -9, 'concrete');
  m.box(30.9, 1.7, -10.4, 32, 2.8, -9.3, 'rust'); m.box(31.35, 2.8, -10.2, 32.25, 3.7, -9.3, 'rust'); m.box(31.1, 3.7, -10, 31.8, 4.4, -9.3, 'rust');
  m.planter(25.4, -14.8, 28.4, -13.7); m.planter(35.4, -14.8, 38.4, -13.7); m.planter(24.2, -6.2, 25.3, -3.4); m.planter(36.6, -6.4, 37.7, -3.2);
  m.truck(27.4, -9.6, 'z', 'olive', -1);
  m.box(33.8, KERB, -4.4, 36, 2.6, -2.4, 'containerGreen'); m.box(33.5, 2.6, -4.7, 36.3, 2.75, -2.1, 'steel');
  m.crate(35.6, -9.8, 1.3, KERB); m.crate(36.9, -9.6, 1.1, KERB); m.crate(36, -9.8, 0.9, KERB + 1.3);
  m.post(23.6, -15.4, 0, 1.4); m.post(39, -15.4, -1.4, 0);
}

/* ---------------- The avenue and its fountain ---------------- */
function plaza(m: City): void {
  m.box(-6.8, -0.2, -9, 6.8, KERB, 9, 'sandstone');
  for (const [x0, z0, x1, z1] of [[-2.2, -2.2, 2.2, -1.85], [-2.2, 1.85, 2.2, 2.2], [-2.2, -1.84, -1.85, 1.84], [1.85, -1.84, 2.2, 1.84]] as const) m.box(x0, KERB, z0, x1, 0.8, z1, 'concrete');
  m.box(-1.86, KERB, -1.86, 1.86, 0.6, 1.86, 'glass');
  m.box(-0.85, 0.6, -0.85, 0.85, 2.3, 0.85, 'concrete');
  m.box(-1.2, 2.3, -1.2, 1.2, 2.62, 1.2, 'concrete', { hidden: true }); m.pipe(0, 2.3, 0, 0, 2.62, 0, 1.45, 'concrete'); m.pipe(0, 2.62, 0, 0, 2.66, 0, 1.3, 'glass');
  m.pipe(0, 2.6, 0, 0, 3.9, 0, 0.28, 'concrete'); m.pipe(0, 3.9, 0, 0, 4.1, 0, 0.75, 'concrete'); m.pipe(0, 4.1, 0, 0, 4.9, 0, 0.14, 'rust');
  m.planter(-5.6, -6.6, -2.8, -5.5); m.planter(2.8, 5.5, 5.6, 6.6); m.planter(-5.4, 3.2, -4.3, 6.2); m.planter(4.3, -6.2, 5.4, -3.2);
  m.box(-0.2, KERB, -7.6, 1.8, 0.6, -7, 'wood'); m.box(-1.8, KERB, 7, 0.2, 0.6, 7.6, 'wood');
  m.box(-6.4, KERB, -2.4, -4.4, 2.5, -0.6, 'containerBlue'); m.box(-6.7, 2.5, -2.7, -4.1, 2.64, -0.3, 'steel');
  m.trim(-4.42, 1.15, -2.2, -4.36, 2.2, -0.8, 'rubber'); m.trim(-4.4, 1.05, -2.25, -4.1, 1.12, -0.75, 'wood'); m.poster('x', -0.59, -5.4, 0.8, 1.1, 1.3, 'containerYellow');
  m.crate(5.6, 1.2, 1.1, KERB); m.crate(5.5, 2.3, 0.9, KERB);
}

/* ---------------- Asphalt: only where it shows, the pavements cover the rest ---------------- */
function ground(m: City, HX: number, HZ: number): void {
  const road = (x0: number, z0: number, x1: number, z1: number) => m.box(x0, -1, z0, x1, 0, z1, 'asphalt');
  for (const s of [-1, 1]) {
    const z = (a: number, b: number) => (s > 0 ? [a, b] : [-b, -a]) as [number, number];
    const [y0, y1] = z(31.4, HZ + 1), [r0, r1] = z(22.3, 31.4), [s0, s1] = z(16.1, 22.3), [a0, a1] = z(8.9, 16.1);
    road(-HX - 1, y0, HX + 1, y1); road(-HX - 1, s0, HX + 1, s1); road(-6.9, a0, 6.9, a1);
    road(-HX - 1, r0, -39.5, r1); road(39.5, r0, HX + 1, r1);
  }
  road(-HX - 1, -16.1, -39.5, 16.1); road(39.5, -16.1, HX + 1, 16.1); road(-39.5, -1.8, -6.7, 1.8); road(6.7, -1.8, 39.5, 1.8);
}

/* ---------------- Streets ---------------- */
function streets(m: City): void {
  // Pavements: one slab under each block, kerbs come for free.
  for (const s of [-1, 1]) {
    const z = (a: number, b: number) => (s > 0 ? [a, b] : [-b, -a]) as [number, number];
    const [a, b] = z(1.7, 16.2), [c, d] = z(22.2, 31.5);
    m.box(-39.6, -0.2, a, -6.8, KERB, b, 'concrete'); m.box(-39.6, -0.2, c, 39.6, KERB, d, 'concrete');
    m.box(6.8, -0.2, a, s > 0 ? 39.6 : 22.65, KERB, b, 'concrete');
    const mid = s * 19.2;
    m.stripe('x', mid, -43.5, -8, 0.14, 'containerYellow', 2.4); m.stripe('x', mid, 8.4, 43.5, 0.14, 'containerYellow', 2.4);
    m.stripe('x', s * 16.55, -39, -8, 0.1); m.stripe('x', s * 21.85, -39, -8, 0.1); m.stripe('x', s * 16.55, 8, 39, 0.1); m.stripe('x', s * 21.85, 8, 39, 0.1);
    m.zebra('x', -8.2, s > 0 ? 16.2 : -22.2, s > 0 ? 22.2 : -16.2); m.zebra('x', 8.2, s > 0 ? 16.2 : -22.2, s > 0 ? 22.2 : -16.2);
    m.zebra('z', s * 14.6, -6.8, 6.8);
    m.stripe('z', 0, s > 0 ? 9.6 : -13, s > 0 ? 13 : -9.6, 0.14, 'containerYellow');
  }

  // South street, west to east.
  m.truck(-27.4, 20.7, 'x', 'olive', 1);
  m.car(-36.4, 17.4, 'x', 'steel'); m.car(-15.6, 17.4, 'x', 'plaster', 0, -1);
  m.barrier(-19.4, 19.2, 'z'); m.barrier(-10.6, 21, 'x'); m.barrier(-2.6, 18.6, 'x'); m.barrier(4.6, 20.4, 'z');
  m.bus(14.6, 18, 'x', 'containerRed');
  m.container(29.6, 20.8, 'x', 'containerBlue'); m.car(24.6, 17.4, 'x', 'rust'); m.barrier(36, 18.4, 'z');
  // North street, east to west.
  m.truck(17.6, -20.7, 'x', 'rust', -1);
  m.car(35, -17.4, 'x', 'olive', 0, -1); m.car(10.4, -17.4, 'x', 'plaster'); m.barrier(24.6, -19.6, 'z'); m.barrier(6.2, -20.8, 'x'); m.barrier(-1.8, -18.6, 'x');
  m.container(-14.4, -20.8, 'x', 'containerGreen'); m.car(-20.6, -17.4, 'x', 'steel', 0, -1);
  m.bus(-29.4, -20.6, 'x', 'containerYellow'); m.barrier(-38.4, -18.6, 'z');
  // Avenue.
  m.car(-4.7, 12.2, 'z', 'olive'); m.car(4.7, -12, 'z', 'rust', 0, -1);

  for (const x of [-7.4, 7.4]) for (const z of [-15.7, 15.7]) m.signal(x, z);
  for (const [x, z] of [[-24, 19.8], [5.2, 18.2], [27, -18], [-3.4, -20.6], [2.6, 11.4], [-41.6, -8]] as const) m.trim(x - 0.4, 0, z - 0.4, x + 0.4, 0.012, z + 0.4, 'steel');
  for (const [x, z] of [[-9.4, 15.5], [22, 15.7], [-24.6, -15.7], [21.8, -22.8], [-22.6, 22.9]] as const) {
    m.trim(x - 0.12, KERB, z - 0.12, x + 0.12, KERB + 0.62, z + 0.12, 'containerRed'); m.trim(x - 0.2, KERB + 0.34, z - 0.07, x + 0.2, KERB + 0.48, z + 0.07, 'steel');
  }

  // West and east alleys.
  m.container(-42.6, 0, 'z', 'containerRed'); m.dumpster(-40.4, -14.8, 'z', 'containerGreen'); m.dumpster(-40.4, 5, 'z', 'containerBlue'); m.crate(-43.2, 10.8, 1.2); m.crate(-43.1, 12, 1);
  m.crate(-43.2, -9.6, 1.2); m.container(-40.9, 26.8, 'z', 'containerGreen'); m.dumpster(-43.2, -27.4, 'z', 'containerGreen');
  m.container(42.6, 5.6, 'z', 'containerGreen'); m.dumpster(43.2, -4.6, 'z', 'containerBlue'); m.crate(40.4, 12.2, 1.2); m.crate(40.4, 13.3, 1); m.barrier(41.8, -12, 'x');
  m.container(40.9, -26.8, 'z', 'containerRed'); m.dumpster(43.2, 27.6, 'z', 'containerGreen');
  // The alley that crosses the map.
  m.dumpster(-27.4, 0.8, 'x', 'containerGreen'); m.dumpster(-11, -0.8, 'x', 'containerBlue'); m.dumpster(12.6, 0.8, 'x', 'containerGreen'); m.crate(23.8, -0.6, 1.1);
  m.dumpster(-23.1, -8.6, 'z', 'containerGreen', KERB); m.crate(-24.2, 5.2, 1.1, KERB); m.dumpster(24.3, 6.4, 'z', 'containerBlue', KERB);

  for (const [x, z, dz] of [[-24, 15.9, 1.3], [2, 22.6, -1.3], [21, 22.6, -1.3], [36.6, 15.9, 1.3], [-36, -22.6, 1.3], [-6, -15.9, -1.3], [12, -22.6, 1.3]] as const) m.post(x, z, 0, dz);
}

/* ---------------- The two rows that shut the spawns off from the streets ---------------- */
function rows(m: City): void {
  // Stations: each team leaves through one, around a wall that hides the courtyard behind.
  for (const s of [-1, 1] as const) {
    const at = (a: number, b: number) => (s > 0 ? [a, b] : [-b, -a]) as [number, number];
    const hole = (a: number, b: number, hi: number): Hole => { const [p, q] = at(a, b); return { a: p, b: q, lo: 0, hi }; };
    // A little proud of the shops on both sides, whose walls it shares.
    const [x0, x1] = [-7, 7], [z0, z1] = at(ROW, REAR), street = s * (ROW - 0.03), yard = s * (REAR + 0.03);
    m.finish(x0, z0, x1, z1, 'tile');
    m.front('x', street, x0, x1, 6.45, 'steel', [], [hole(2.6, 6, 2.8)]);
    m.front('x', yard, x0, x1, 6.45, 'concrete', [], [hole(-6, -2.8, 2.8)]);
    m.deck(x0, z0, x1, z1, 4.4, 'concrete');
    const [w0, w1] = at(ROW, 29);
    m.box(-0.15 - s * 0.6, 0, w0, 0.15 - s * 0.6, 4.1, w1, 'tile');
    const [t0, t1] = at(25.6, 28.8), [b0, b1] = at(1.2, 1.9), [c0, c1] = at(-5.8, -3.4), [k0, k1] = at(24.5, 26.4);
    m.box(b0, G, t0, b1, 1.15, t1, 'steel'); m.box(c0, G, k0, c1, 2.5, k1, 'plaster');
    // Ticket office glazing, a departures board and posters.
    m.trim(c0 - 0.03, 1.2, k0 + 0.2, c1 + 0.03, 2.1, k1 - 0.2, 'glass'); m.trim(c0 + 0.2, 1.2, k0 - 0.03, c1 - 0.2, 2.1, k1 + 0.03, 'glass'); m.trim(c0 - 0.06, 2.3, k0 - 0.06, c1 + 0.06, 2.42, k1 + 0.06, 'containerRed');
    m.trim(s * 3.6 - 1.4, 2.9, s * 27.6 - 0.06, s * 3.6 + 1.4, 3.7, s * 27.6 + 0.06, 'rubber'); m.trim(s * 3.6 - 1.3, 3, s * 27.6 - 0.07, s * 3.6 + 1.3, 3.2, s * 27.6 + 0.07, 'containerYellow');
    m.poster('z', s * 6.85, s * 26, 1, 1.2, 1.7, 'containerYellow'); m.poster('z', s * 6.85, s * 29.4, 1, 1.2, 1.7, 'containerBlue'); m.poster('z', s * -6.85, s * 28.4, 1, 1.2, 1.7, 'containerGreen');
    m.poster('x', s * (REAR - 0.12), s * 2.4, 1, 2.2, 1.4, 'olive');
    m.lamp(s * 3.8, 4.1, s * 27.4, 8, [0.86, 0.93, 1]); m.lamp(s * -3.6, 4.1, s * 29.2, 8, [0.86, 0.93, 1]);
    // Glazing above the doors and a canopy.
    for (const x of [-5.5, -2.75, 0, 2.75, 5.5]) m.trim(x - 1.25, 3.4, street - W / 2 - 0.04, x + 1.25, 4.36, street + W / 2 + 0.04, 'glass');
    for (const x of [-5.4, -2.4]) m.trim(s * x - 1.2, 0.5, street - W / 2 - 0.04, s * x + 1.2, 2.8, street + W / 2 + 0.04, 'glass');
    const [n0, n1] = at(22.5, ROW - 0.16);
    m.box(-6.8, 2.98, n0, 6.8, 3.14, n1, 'steel');
  }

  // South: pawn shop with a store room over it, diner, and two blocks nobody can enter.
  {
    const x0 = -20, x1 = -7, z0 = ROW, z1 = REAR, top = L2 + 1.2;
    m.finish(x0, z0, x1, z1, 'wood');
    m.front('x', z0, x0, x1, top, 'plaster', [{ y: 0, shut: [-17.2, -9.6], w: 3, sill: 0.6, head: 2.6 }, { y: L1, open: [-17.6, -13.4, -9.4], w: 1.5 }],
      [{ a: -14.2, b: -12.6, lo: 0, hi: 2.6 }], 'containerBlue');
    m.front('x', z1, x0, x1, top, 'plaster', [], [{ a: -19.4, b: -17.9, lo: 0, hi: 2.5 }, { a: -19.4, b: -17.9, lo: L1 - 0.02, hi: L1 + 2.4 }]);
    m.front('z', x0, z0, z1, top, 'plaster', [{ y: L1, shut: [27.7] }]); m.front('z', x1, z0, z1, top, 'plaster', []);
    const up = m.flight('x', -8.6, -13.6, 29.6, z1 - 0.15, G, L1, 'wood', 'n');
    m.deck(x0, z0, x1, z1, L1, 'wood', [up]); m.deck(x0, z0, x1, z1, L2, 'concrete');
    m.box(-11.8, G, 25.2, -11, 1.2, 28.4, 'wood'); m.trim(-11.9, 1.2, 25.1, -10.9, 1.25, 28.5, 'containerBlue'); m.shelf(-7.55, 25, -7.15, 28.6, G, 2.3);
    m.shelf(-19.6, 25, -16.8, 25.5, G, 1.2); m.shelf(-17.6, 28, -14.8, 28.5, G, 2);
    m.poster('x', 31.24, -16.2, 1.2, 1.4, 1, 'containerRed');
    m.fence(-13.4, 29.15, -8.5, 29.15, L1);
    m.crate(-15.6, 26.6, 1.1, L1); m.crate(-15.5, 27.7, 0.9, L1); m.shelf(-11.9, 25, -11.4, 27, L1, 2); m.crate(-7.8, 27.6, 1, L1);
    m.box(-15.4, L1, 29.4, -14.8, L1 + 1.9, 31.2, 'steel');
    for (const y of [0, L1]) { m.lamp(-16.8, y + F - SLAB, 27, 6); m.lamp(-9.8, y + F - SLAB, 26.8, 6); }
    m.box(-15.4, 2.75, 22.9, -11.4, 2.88, z0 - 0.16, 'containerBlue');
    m.flight('x', -12.6, -17.6, 31.56, 33.2, 0, L1, 'grate', '', true);
    m.box(-19.6, L1 - 0.2, 31.54, -17.6, L1 - 0.006, 33.2, 'grate', { side: 'hazard' });
    m.fence(-19.55, 31.6, -19.55, 33.15, L1); m.fence(-19.5, 33.15, -17.6, 33.15, L1);
  }
  {
    const x0 = 7, x1 = 20, z0 = ROW, z1 = REAR, top = 5.6;
    m.finish(x0, z0, x1, z1, 'tile');
    m.front('x', z0, x0, x1, top + 0.04, 'tile', [{ y: 0, open: [15, 18], shut: [8.8], w: 2.4, sill: 1, head: 2.5 }], [{ a: 11, b: 12.6, lo: 0, hi: 2.5 }], 'containerRed');
    m.front('x', z1, x0, x1, top, 'plaster', [], [{ a: 17.6, b: 19.1, lo: 0, hi: 2.5 }]);
    m.front('z', x0, z0, z1, 6.4, 'plaster', []); m.front('z', x1, z0, z1, top, 'plaster', [{ y: 0, shut: [27.6] }]);
    m.deck(x0, z0, x1, z1, 4.2, 'concrete');
    m.box(8, G, 27.4, 15.6, 1.2, 28.2, 'containerRed'); m.trim(7.9, 1.2, 27.3, 15.7, 1.26, 28.3, 'steel'); m.box(7.4, G, 30.4, 14, 1.1, 31.2, 'steel');
    for (let x = 8.6; x < 15.5; x += 1.1) { m.pipe(x, G, 26.9, x, 0.85, 26.9, 0.05, 'steel'); m.pipe(x, 0.85, 26.9, x, 0.93, 26.9, 0.2, 'containerRed'); }
    m.trim(8, 2.9, 31.15, 13.6, 3.6, 31.22, 'rubber'); for (let x = 8.3; x < 13; x += 1.35) m.trim(x, 3, 31.14, x + 1.1, 3.5, 31.2, 'containerYellow');
    m.poster('z', 7.15, 25.6, 1.3, 1.4, 1, 'containerYellow');
    for (const x of [14, 16.6, 19.2]) m.box(x - 0.18, G, 24.4, x + 0.18, 1.2, 26, 'containerRed');
    m.facade('x', 29.4, 15.6, x1, 0, 3.9, 'tile', [{ a: 16.2, b: 17.7, lo: 0, hi: 2.5 }], 0.2);
    m.lamp(10.4, 3.9, 26, 7); m.lamp(16.8, 3.9, 26.6, 7); m.lamp(12, 3.9, 29.8, 6, [0.86, 0.93, 1]); m.lamp(18.4, 3.9, 30.4, 5, [0.86, 0.93, 1]);
    m.trim(x0, 4.4, z0 - 0.25, x1 + 0.1, 5.3, z0 - 0.1, 'containerRed');
    m.box(10.2, 2.75, 22.9, 13.4, 2.88, z0 - 0.16, 'containerRed');
  }
  // Closed blocks: panes in front (street) and at the back (yard).
  const block = (x0: number, x1: number, s: 1 | -1, h: number, mat: Mat) => m.mass(x0 - W / 2, (s > 0 ? ROW : -REAR) - W / 2, x1 + W / 2, (s > 0 ? REAR : -ROW) + W / 2, h, mat);
  const glaze = (face: number, list: number[], y: number, w: number, h: number, frame: Mat = 'steel') => m.panes('x', face + Math.sign(face) * -W / 2, list, y, w, h, frame);
  const back = (s: number, list: number[], y: number, w: number, h: number, frame: Mat = 'steel') => m.panes('x', s * (REAR + W / 2), list, y, w, h, frame);
  for (const s of [-1, 1]) {
    back(s, [-5, -1.6, 1.8, 5.2].map((x) => x * s), 4.4, 1.7, 1.4, 'concrete');
    m.trim(s * 6.6 - 0.07, 0, s * (REAR + 0.2) - 0.05, s * 6.6 + 0.07, 6.4, s * (REAR + 0.2) + 0.05, 'rust');
  }
  back(1, [-36.4, -31.4, -26.4], 1.2, 1.6, 1.3); back(1, [-36.4, -31.4, -26.4], 5, 1.6, 1.4); back(1, [26, 30.6, 35.2], 1.2, 1.6, 1.4, 'concrete'); back(1, [26, 30.6, 35.2], 5, 1.6, 1.5, 'concrete');
  back(1, [9.4, 13.4], 1.3, 1.8, 1.1, 'containerRed'); back(1, [-10], L1 + 0.95, 1.6, 1.5, 'containerBlue');
  back(-1, [-36.4, -31.4, -26.4], 1.2, 1.7, 1.4, 'concrete'); back(-1, [-36.4, -31.4], 5, 1.7, 1.4, 'concrete'); back(-1, [-14, -9.6], 1.3, 1.6, 1.3, 'wood'); back(-1, [9.4, 14.4], 1.2, 1.8, 1.6); back(-1, [9.4, 14.4], 5, 1.8, 1.6); back(-1, [29, 33.4], L1 + 1.2, 1.4, 1.5);
  block(-39.5, -23, 1, 10.6, 'concrete');
  glaze(ROW, [-37, -33.2, -29.4, -25.6], L1 + 0.6, 2.6, 1.7); glaze(ROW, [-37, -33.2, -29.4, -25.6], L2 + 0.6, 2.6, 1.7);
  for (const x of [-36.6, -31.2, -26]) m.shutter('x', ROW, x - 1.7, x + 1.7, 2.7, x === -31.2 ? 'containerBlue' : 'corrugated');
  block(23, 39.5, 1, 8.4, 'brick');
  glaze(ROW, [25.4, 29.2, 33.2, 37], L1 + 0.8, 1.7, 1.7, 'concrete');
  for (const x of [26.2, 36.2]) m.shutter('x', ROW, x - 2, x + 2, 2.8, 'containerGreen');
  glaze(ROW, [31.2], 0.9, 2.6, 1.8, 'concrete');

  // North: fire station, post office, courthouse. The bank stands on its own.
  block(-39.5, -23, -1, 8, 'brick');
  for (const x of [-36.4, -31.3, -26.2]) m.shutter('x', -ROW, x - 2, x + 2, 3.4, 'containerRed');
  glaze(-ROW, [-37, -33, -29.4, -25.6], 5, 1.7, 1.6, 'concrete');
  m.box(-28, 8, -30.6, -24, 13.6, -26.4, 'brick', { hidden: true }); m.trim(-28, 8, -30.6, -24, 13.6, -26.4, 'brick'); m.trim(-28.2, 13.6, -30.8, -23.8, 13.9, -26.2, 'concrete');
  m.panes('x', -26.4, [-27.1, -26, -24.9], 11.2, 0.7, 1.6, 'concrete');
  {
    const x0 = -20, x1 = -7, z0 = -REAR, z1 = -ROW, top = 6.6;
    m.finish(x0, z0, x1, z1, 'tile');
    m.front('x', z1, x0, x1, top, 'plasterDark', [{ y: 0, open: [-18, -15], shut: [-8.8], w: 2.4, sill: 1, head: 2.5 }, { y: 3.6, shut: [-18, -15, -12, -8.8], w: 1.6, sill: 0.9, head: 2.3 }], [{ a: -12.6, b: -11, lo: 0, hi: 2.5 }], 'wood');
    m.front('x', z0, x0, x1, top, 'plasterDark', [], [{ a: -19.1, b: -17.6, lo: 0, hi: 2.5 }]);
    m.front('z', x0, z0, z1, top, 'plasterDark', [{ y: 0, shut: [-27.6] }]); m.front('z', x1, z0, z1, top, 'plasterDark', []);
    m.deck(x0, z0, x1, z1, 4, 'concrete');
    m.box(-15.6, G, -28.2, -8, 1.2, -27.4, 'wood'); m.trim(-15.7, 1.2, -28.3, -7.9, 1.26, -27.3, 'containerYellow'); m.shelf(-14, -31.2, -7.4, -30.8, G, 2.2);
    for (let x = -14; x < -8; x += 1.6) m.trim(x - 0.02, 1.26, -27.85, x + 0.02, 2.14, -27.75, 'steel');
    m.trim(-15.4, 1.55, -27.83, -8.2, 2.1, -27.77, 'glass'); m.poster('z', -7.15, -25.6, 1.2, 1.4, 1.1, 'containerYellow'); m.poster('z', -7.15, -29.4, 1.2, 1.2, 1, 'containerRed');
    m.facade('x', -29.4, x0, -15.6, 0, 3.7, 'plaster', [{ a: -17.7, b: -16.2, lo: 0, hi: 2.5 }], 0.2);
    m.box(-19.7, G, -26, -19.1, 1.9, -24.4, 'steel'); m.crate(-9, -26, 1, G);
    m.lamp(-10.4, 3.7, -26, 7); m.lamp(-16.8, 3.7, -26.6, 7); m.lamp(-12, 3.7, -29.6, 6); m.lamp(-18.4, 3.7, -30.4, 5);
    m.box(-13.4, 2.75, z1 + 0.16, -10.2, 2.88, -22.9, 'containerYellow');
  }
  block(7, 17, -1, 9.6, 'concrete');
  glaze(-ROW, [8.8, 12, 15.2], 0.9, 1.9, 1.9); glaze(-ROW, [8.8, 12, 15.2], L1 + 0.7, 1.9, 1.8); glaze(-ROW, [8.8, 12, 15.2], L2 + 0.4, 1.9, 1.6);

  // Nobody lands on these roofs: they look straight down on the spawns.
  const clip = { hidden: true, clip: true };
  for (const s of [-1, 1]) for (const z of [ROW - 0.1, REAR]) m.box(-39.6, 6.4, Math.min(s * z, s * (z + 0.1)), 39.6, 26, Math.max(s * z, s * (z + 0.1)), 'steel', clip);
}

/* ---------------- Spawn courtyards and the yards beside them ---------------- */
function yards(m: City): void {
  for (const s of [-1, 1] as const) {
    const [z0, z1] = s > 0 ? [REAR, 40] : [-40, -REAR], [g0, g1] = s > 0 ? [36, 39.4] : [-39.4, -36], [b0, b1] = s > 0 ? [34.8, 40] : [-40, -34.8];
    for (const x of [-12, 12]) m.facade('z', x, z0, z1, 0, 6.4, 'brick', [{ a: g0, b: g1, lo: 0, hi: 3.4 }], W);
    for (const x of [-8.7, 8.7]) m.box(x - 0.15, 0, b0, x + 0.15, 3.4, b1, 'corrugated');
    m.lamp(-11.6, 5, s * 33.4, 7); m.lamp(11.6, 5, s * 33.4, 7);
    m.crate(s * 7.6, s * 32.6, 1.1); m.barrel(s * 7.7, s * 39.2, 'rust');
    m.stripe('x', s * 32.6, -5.6, 5.6, 0.12, 'plaster');
  }
  m.container(-30, 35.4, 'x', 'containerRed'); m.dumpster(-22, 39, 'x', 'containerGreen'); m.car(-37.6, 38.4, 'x', 'olive', 0, -1); m.crate(-24.4, 32.6, 1.2);
  m.container(31, 36, 'x', 'containerYellow'); m.car(23.4, 38.6, 'x', 'rust'); m.crate(37.4, 32.6, 1.2); m.crate(38.6, 32.7, 1); m.dumpster(17.4, 33, 'x', 'containerBlue');
  m.container(-30.6, -36, 'x', 'containerBlue'); m.car(-22.6, -38.6, 'x', 'steel'); m.crate(-37.4, -32.6, 1.2); m.dumpster(-17.4, -33, 'x', 'containerGreen');
  m.container(34, -36.4, 'x', 'containerGreen'); m.truck(25.4, -38, 'x', 'olive', 1); m.crate(40.4, -33, 1.2);
  m.lamp(-43.6, 5, -34, 7); m.lamp(43.6, 5, -34, 7); m.lamp(-43.6, 5, 34, 7); m.lamp(43.6, 5, 34, 7);
}

/* ---------------- The edge of the map: more city ---------------- */
function edge(m: City, HX: number, HZ: number): void {
  const wall = (side: 'w' | 'e' | 'n' | 's', a: number, b: number, h: number, mat: Mat) => {
    if (side === 'w') m.trim(-HX - 1, 0, a, -HX, h, b, mat); else if (side === 'e') m.trim(HX, 0, a, HX + 1, h, b, mat);
    else if (side === 'n') m.trim(a, 0, -HZ - 1, b, h, -HZ, mat); else m.trim(a, 0, HZ, b, h, HZ + 1, mat);
  };
  // One solid wall per side; the buildings drawn on it differ in height and material.
  const solid = { hidden: true };
  m.box(-HX - 1, 0, -HZ - 1, HX + 1, 8, -HZ, 'brick', solid); m.box(-HX - 1, 0, HZ, HX + 1, 8, HZ + 1, 'brick', solid);
  m.box(-HX - 1, 0, -HZ, -HX, 8, HZ, 'brick', solid); m.box(HX, 0, -HZ, HX + 1, 8, HZ, 'brick', solid);
  for (const [a, b, h, mat] of [[-41, -25, 8.4, 'brick'], [-25, -13, 13, 'concrete'], [-13, 2, 8, 'plasterDark'], [2, 15, 9.5, 'brick'], [15, 25, 13.5, 'plaster'], [25, 41, 8, 'concrete']] as const) wall('w', a, b, h, mat);
  for (const [a, b, h, mat] of [[-41, -25, 8, 'concrete'], [-25, -14, 14, 'brick'], [-14, 1, 9, 'plaster'], [1, 15, 8, 'concrete'], [15, 25, 12.6, 'plasterDark'], [25, 41, 8.6, 'brick']] as const) wall('e', a, b, h, mat);
  for (const [a, b, h, mat] of [[-44, -18, 8, 'plasterDark'], [-18, 10, 10, 'brick'], [10, 44, 8.6, 'concrete']] as const) { wall('n', a, b, h, mat); wall('s', -b, -a, h, mat); }
  const clip = { hidden: true, clip: true }, top = 28;
  m.box(-HX - 1, 7, -HZ - 1, HX + 1, top, -HZ, 'brick', clip); m.box(-HX - 1, 7, HZ, HX + 1, top, HZ + 1, 'brick', clip);
  m.box(-HX - 1, 7, -HZ, -HX, top, HZ, 'brick', clip); m.box(HX, 7, -HZ, HX + 1, top, HZ, 'brick', clip);

  // Windows and doors, so the walls read as the backs and fronts of buildings.
  for (const s of [-1, 1]) {
    const x = s * HX, band = (z0: number, z1: number, y: number, h: number, mat: Mat = 'glass', d = 0.05) => m.trim(x - d, y, z0, x + d, y + h, z1, mat);
    for (const c of [-19.2, 19.2]) {
      for (const y of [4.3, 7.7, 10.6]) for (const dz of [-3, 0, 3]) { band(c + dz - 1, c + dz + 1, y - 0.08, 1.86, 'steel', 0.04); band(c + dz - 0.9, c + dz + 0.9, y, 1.7); }
      band(c - 2.3, c + 2.3, 0, 3.3, 'steel', 0.05); band(c - 2.1, c + 2.1, 0, 3.1, 'corrugated', 0.07);
    }
    for (const z of [-34, -8, -4, 5, 10, 33]) for (const y of [1.6, 5]) { band(z - 0.8, z + 0.8, y - 0.08, 1.66, 'steel', 0.04); band(z - 0.7, z + 0.7, y, 1.5); }
    for (const px of [-40, -34, -27, -21, -15, 15, 21, 27, 34, 40]) { m.trim(px - 0.9, 4.4, s * HZ - 0.04, px + 0.9, 6.1, s * HZ + 0.04, 'steel'); m.trim(px - 0.8, 4.5, s * HZ - 0.05, px + 0.8, 6, s * HZ + 0.05, 'glass'); }
    for (const px of [-6, -2, 2, 6]) { m.trim(px - 0.9, 5.4, s * HZ - 0.04, px + 0.9, 7.3, s * HZ + 0.04, 'concrete'); m.trim(px - 0.8, 5.5, s * HZ - 0.05, px + 0.8, 7.2, s * HZ + 0.05, 'glass'); }
  }

  // Skyline.
  for (const [x, z, sx, h, sz, mat] of [
    [-54, -34, 16, 26, 20, 'concrete'], [-56, -10, 18, 38, 18, 'brick'], [-53, 14, 14, 24, 20, 'plasterDark'], [-58, 36, 20, 32, 18, 'concrete'],
    [54, -32, 16, 34, 18, 'plasterDark'], [57, -8, 18, 24, 22, 'concrete'], [54, 14, 14, 42, 16, 'steel'], [56, 36, 18, 26, 20, 'brick'],
    [-34, -52, 20, 30, 16, 'plaster'], [-12, -54, 16, 44, 16, 'steel'], [10, -51, 18, 22, 14, 'brick'], [34, -53, 20, 36, 16, 'concrete'],
    [-32, 53, 18, 36, 16, 'brick'], [-10, 51, 18, 24, 14, 'concrete'], [12, 54, 16, 40, 16, 'plasterDark'], [34, 52, 20, 28, 14, 'steel'],
    [-84, -20, 20, 56, 24, 'steel'], [80, -44, 24, 62, 20, 'concrete'], [20, 86, 26, 58, 20, 'steel'], [-24, -88, 24, 60, 22, 'concrete'],
  ] as const) m.backdrop(x, 0, z, sx, h, sz, mat);
  // Tower crane over the building site.
  m.trim(49, 0, 7, 50.4, 34, 8.4, 'containerYellow'); m.trim(30, 34, 7.3, 62, 35.2, 8.1, 'containerYellow');
  m.trim(49, 34, 7, 50.4, 39, 8.4, 'containerYellow'); m.trim(58, 32, 7, 61.6, 34, 8.4, 'concrete'); m.trim(33.95, 24, 7.65, 34.05, 34, 7.75, 'rubber');
}

/**
 * All lettering shares one texture, packed in rows in the order given here. Two or three per line below is what fits a
 * row; one row more and the last signs fall off the edge.
 */
function signs(m: City): void {
  m.sign(33.8, KERB + 0.01, -7, 'up', 'A', 3.4); m.sign(-34.2, G + 0.01, -10.4, 'up', 'B', 3); m.sign(-32.9, 3.75, -14.59, 'n', 'PARKING', 0.8, 'dark');
  m.sign(-8.8, 13.45, -8, 'e', 'HOTEL MERIDIAN', 1.15, 'dark'); m.sign(-39.7, 3.4, -9.2, 'w', 'SITE B', 0.75, 'hazard');
  m.sign(0, 5.4, -23.76, 's', 'NORTH STATION', 0.9, 'dark'); m.sign(8.76, 13.7, -8, 'w', 'HALDEN', 1.2, 'dark');
  m.sign(0, 5.4, 23.76, 'n', 'SOUTH STATION', 0.9, 'dark'); m.sign(22.76, 3.55, -10.2, 'e', 'SITE A', 0.75, 'hazard');
  m.sign(8.81, 5.6, 7.9, 'w', 'CINEMA', 1.3); m.sign(29.75, 6.9, -22.26, 's', 'BANK', 1); m.sign(13.4, 4.85, 23.7, 'n', 'DINER', 0.75);
  m.sign(-17, 3.35, 14.63, 's', 'LINDEN CT', 0.65); m.sign(-13.4, 6.3, 23.8, 'n', 'PAWN SHOP', 0.9, 'dark');
  m.sign(-32.2, 3.75, 14.59, 's', 'MARKET HALL', 0.9); m.sign(-31.3, 4.35, -23.8, 's', 'FIRE DEPT', 0.8);
}

/**
 * DOWNTOWN HEIGHTS
 *
 *                          north: defenders
 *   +-------+--------------+--------+---------+--------+------------+-------+
 *   |       | fire station |  post  | station | court  |    bank    |       |
 *   |       +=================== north street =====================+       |
 *   | west  |  garage (B)  | hotel  |         | tower  | square (A) | east  |
 *   | alley +------------ back alley - plaza - back alley ---------+ alley |
 *   |       | market hall  | linden |         | cinema |    site    |       |
 *   |       +=================== south street =====================+       |
 *   |       |   offices    |  pawn  | station | diner  |  offices   |       |
 *   +-------+--------------+--------+---------+--------+------------+-------+
 *                          south: attackers
 */
export function downtown(): MapDef {
  const m = new City();
  const HX = 44, HZ = 40;
  ground(m, HX, HZ); streets(m); plaza(m); square(m);
  garage(m); hotel(m); apartments(m); market(m); tower(m); cinema(m); site(m); bank(m);
  rows(m); yards(m); edge(m, HX, HZ); signs(m);

  const PI = Math.PI, up = 0.17;
  // Everybody starts looking at their station's door, not at the wall of the courtyard.
  const facing = (row: Spawn[], x: number, z: number): Spawn[] => row.map((s) => ({ ...s, yaw: Math.atan2(s.x - x, s.z - z) }));
  return {
    id: 'downtown',
    name: 'Downtown Heights',
    tagline: 'Eleven buildings, two long streets and somebody on every roof.',
    size: { x: HX, z: HZ },
    boxes: m.boxes, props: m.props, lights: m.lights,
    spawns: {
      attackers: facing(spawnRow(-5, 5, [34.2, 37.2], 5, 0), -4.4, REAR),
      defenders: facing(spawnRow(-5, 5, [-34.2, -37.2], 5, PI), 4.4, -REAR),
      deathmatch: [
        // Streets, yards and alleys.
        { x: 0, y: 0, z: 37, yaw: 0 }, { x: 0, y: 0, z: -37, yaw: PI }, { x: -34, y: 0, z: 33, yaw: PI / 2 }, { x: 36, y: 0, z: 39, yaw: 0 },
        { x: -36, y: 0, z: -39, yaw: PI }, { x: 29, y: 0, z: -34, yaw: -PI / 2 }, { x: -41.6, y: 0, z: 19, yaw: -PI / 2 }, { x: 41.6, y: 0, z: 21, yaw: PI / 2 },
        { x: -41.6, y: 0, z: -19.4, yaw: -PI / 2 }, { x: 41.6, y: 0, z: -19.4, yaw: PI / 2 }, { x: 24.2, y: 0.15, z: -9, yaw: -PI / 2 }, { x: 6, y: 0.15, z: -8, yaw: PI / 2 },
        { x: -6, y: 0.15, z: 8, yaw: -PI / 2 },
        // Ground floors.
        { x: -38.4, y: up, z: -8, yaw: -PI / 2 }, { x: -10.4, y: up, z: -11, yaw: PI / 2 }, { x: -10.6, y: up, z: 3, yaw: PI }, { x: -30.4, y: up, z: 13.2, yaw: 0 },
        { x: 10.4, y: up, z: -12, yaw: -PI / 2 }, { x: 21.4, y: up, z: 5.4, yaw: PI / 2 }, { x: 36.4, y: 0.16, z: 10, yaw: PI / 2 }, { x: 22, y: up, z: -25.2, yaw: -PI / 2 },
        { x: -9, y: up, z: -29.3, yaw: PI / 2 }, { x: 16, y: up, z: 28.8, yaw: PI / 2 },
        // Upstairs.
        { x: -27, y: L1, z: -3, yaw: PI / 2 }, { x: -20.6, y: L1, z: -13, yaw: -PI / 2 }, { x: -20.6, y: L2, z: 12.6, yaw: -PI / 2 }, { x: 20.4, y: L1, z: -3, yaw: PI / 2 },
        { x: 16, y: L3, z: -3, yaw: 0 }, { x: 11, y: L1, z: 2.6, yaw: PI }, { x: 26.6, y: L1, z: 12.4, yaw: -PI / 2 }, { x: 37.8, y: L1, z: -25.4, yaw: PI / 2 }, { x: -18.8, y: L1, z: 25.2, yaw: -PI / 2 },
      ],
    },
    sites: {
      A: { x0: 28.2, z0: -14.8, x1: 38.8, z1: -6, y0: -0.5, y1: 1.4 },
      B: { x0: -38.6, z0: -13.8, x1: -29.4, z1: -5, y0: -0.5, y1: 2.5 },
    },
    hotspots: [
      { name: 'Fountain Plaza', x0: -5.6, z0: -5.4, x1: 5.6, z1: 5.4, y0: -0.5, y1: 2.6 },
      { name: 'Bank Square', x0: 28.4, z0: -13.4, x1: 38.6, z1: -4.6, y0: -0.5, y1: 2.6 },
      { name: 'Market Hall', x0: -38.6, z0: 5.9, x1: -28.4, z1: 14.1, y0: -0.5, y1: 2.8 },
      { name: 'Building Site', x0: 28, z0: 4.4, x1: 38, z1: 13.4, y0: -0.5, y1: 2.8 },
      { name: 'Parking Garage', x0: -38.6, z0: -12.6, x1: -29.4, z1: -3, y0: -0.5, y1: 2.8 },
    ],
    crates: [
      { x: 0, y: KERB, z: 4.2 }, { x: -23.4, y: 0, z: 18.4 }, { x: 34, y: 0, z: 18.8 }, { x: -8.6, y: 0, z: -19.2 },
      { x: 34.2, y: KERB, z: -12.2 }, { x: -41.4, y: 0, z: -22 }, { x: -26, y: 0, z: 37.6 }, { x: 37, y: 0, z: -33.4 },
    ],
    areas: [
      { name: 'Attacker Yard', x0: -12, z0: 31.4, x1: 12, z1: HZ },
      { name: 'Defender Yard', x0: -12, z0: -HZ, x1: 12, z1: -31.4 },
      { name: 'Bombsite A', x0: 28.2, z0: -14.8, x1: 38.8, z1: -6 },
      { name: 'Bombsite B', x0: -38.6, z0: -13.8, x1: -29.4, z1: -5, y1: 3 },
      { name: 'Parking Garage', x0: -39.65, z0: -14.6, x1: -24.8, z1: -1.4 },
      { name: 'Hotel Meridian', x0: -22.7, z0: -14.6, x1: -8.8, z1: -1.4 },
      { name: 'Hotel Meridian', x0: -8.8, z0: -10.6, x1: -7.4, z1: -5.4 },
      { name: 'Linden Court', x0: -22.7, z0: 1.4, x1: -8.8, z1: 14.6 },
      { name: 'Market Hall', x0: -39.65, z0: 1.4, x1: -24.8, z1: 14.6 },
      { name: 'Halden Tower', x0: 8.8, z0: -14.6, x1: 22.7, z1: -1.4 },
      { name: 'Cinema', x0: 8.8, z0: 1.4, x1: 22.7, z1: 14.6 },
      { name: 'Building Site', x0: 24.8, z0: 1.4, x1: 39.6, z1: 14.6 },
      { name: 'Bank', x0: 19.8, z0: -33.4, x1: 39.7, z1: -22.3 },
      { name: 'Pawn Shop', x0: -20.2, z0: 23.8, x1: -6.8, z1: 33.4 },
      { name: 'Diner', x0: 6.8, z0: 23.8, x1: 20.2, z1: 31.6 },
      { name: 'Post Office', x0: -20.2, z0: -31.6, x1: -6.8, z1: -23.8 },
      { name: 'South Station', x0: -7, z0: 23.8, x1: 7, z1: 31.6 },
      { name: 'North Station', x0: -7, z0: -31.6, x1: 7, z1: -23.8 },
      { name: 'Fountain Plaza', x0: -9, z0: -14.4, x1: 9, z1: 14.4 },
      { name: 'Bank Square', x0: 22.7, z0: -16.2, x1: HX, z1: -1.7 },
      { name: 'Back Alley', x0: -39.65, z0: -14.6, x1: 39.6, z1: 14.6 },
      { name: 'North Street', x0: -HX, z0: -24, x1: HX, z1: -14.4 },
      { name: 'South Street', x0: -HX, z0: 14.4, x1: HX, z1: 24 },
      { name: 'North-West Yard', x0: -HX, z0: -HZ, x1: -12, z1: -24 },
      { name: 'North-East Yard', x0: 12, z0: -HZ, x1: HX, z1: -24 },
      { name: 'South-West Yard', x0: -HX, z0: 24, x1: -12, z1: HZ },
      { name: 'South-East Yard', x0: 12, z0: 24, x1: HX, z1: HZ },
      { name: 'West Alley', x0: -HX, z0: -14.6, x1: -39.4, z1: 14.6 },
      { name: 'East Alley', x0: 39.4, z0: -14.6, x1: HX, z1: 14.6 },
      { name: 'Downtown', x0: -HX, z0: -HZ, x1: HX, z1: HZ },
    ],
    sky: {
      sun: [0.52, 0.86, 0.5], sunColor: '#ffe6bf', sunIntensity: 3.5,
      zenith: '#3f76b4', horizon: '#d9d2c4', ground: '#55555a',
      ambient: '#bfd0e6', ambientIntensity: 1.2,
      fog: '#c6c8c8', fogDensity: 0.0042, exposure: 1,
    },
    flyover: [
      { from: [-41, 7, 20.6], to: [-30, 6.2, 20], look: [0, 3.4, 17] },
      { from: [6, 12, 21], to: [-5, 10, 17], look: [-1, 3, -6] },
      { from: [41, 9, -1], to: [37, 7, -18], look: [27, 2.4, -10] },
      { from: [-26, 4.2, -18.4], to: [-14, 5.2, -18.6], look: [14, 3.4, -21] },
    ],
  };
}
