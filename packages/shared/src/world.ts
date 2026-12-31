import type { Vec3 } from './math.ts';

export interface AABB {
  x0: number; y0: number; z0: number;
  x1: number; y1: number; z1: number;
}

export interface RayHit { t: number; nx: number; ny: number; nz: number; box: number }

const CELL = 4;

/**
 * Static collision world: axis-aligned boxes in a uniform XZ grid.
 * It is plain deterministic arithmetic, so the server and every client
 * resolve the same movement from the same input.
 */
export class CollisionWorld {
  readonly boxes: AABB[];
  private readonly cells: Int32Array[];
  private readonly minX: number;
  private readonly minZ: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly stamp: Uint32Array;
  private stampId = 0;
  private readonly found: number[] = [];

  constructor(boxes: AABB[]) {
    this.boxes = boxes;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const b of boxes) {
      x0 = Math.min(x0, b.x0); z0 = Math.min(z0, b.z0);
      x1 = Math.max(x1, b.x1); z1 = Math.max(z1, b.z1);
    }
    this.minX = x0; this.minZ = z0;
    this.cols = Math.max(1, Math.ceil((x1 - x0) / CELL));
    this.rows = Math.max(1, Math.ceil((z1 - z0) / CELL));
    const lists: number[][] = Array.from({ length: this.cols * this.rows }, () => []);
    boxes.forEach((b, i) => {
      const [c0, c1] = [this.col(b.x0), this.col(b.x1)];
      const [r0, r1] = [this.row(b.z0), this.row(b.z1)];
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) lists[r * this.cols + c]!.push(i);
    });
    this.cells = lists.map((l) => Int32Array.from(l));
    this.stamp = new Uint32Array(boxes.length);
  }

  private col(x: number): number {
    return Math.max(0, Math.min(this.cols - 1, Math.floor((x - this.minX) / CELL)));
  }
  private row(z: number): number {
    return Math.max(0, Math.min(this.rows - 1, Math.floor((z - this.minZ) / CELL)));
  }

  /** Indices of boxes overlapping the given volume. The returned array is reused. */
  query(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
    const out = this.found;
    out.length = 0;
    const id = ++this.stampId;
    const c0 = this.col(x0), c1 = this.col(x1), r0 = this.row(z0), r1 = this.row(z1);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = this.cells[r * this.cols + c]!;
        for (let k = 0; k < cell.length; k++) {
          const i = cell[k]!;
          if (this.stamp[i] === id) continue;
          this.stamp[i] = id;
          const b = this.boxes[i]!;
          if (b.x0 < x1 && b.x1 > x0 && b.y0 < y1 && b.y1 > y0 && b.z0 < z1 && b.z1 > z0) out.push(i);
        }
      }
    }
    return out;
  }

  overlaps(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    return this.query(x0, y0, z0, x1, y1, z1).length > 0;
  }

  /** Nearest hit along a normalized ray, or null. Boxes containing the origin are ignored. */
  raycast(o: Vec3, d: Vec3, maxT: number): RayHit | null {
    let best = maxT, axis = -1, bestBox = -1;
    const ix = 1 / d.x, iy = 1 / d.y, iz = 1 / d.z;
    const id = ++this.stampId;

    // Walk grid cells along the ray in the XZ plane.
    let c = Math.floor((o.x - this.minX) / CELL);
    let r = Math.floor((o.z - this.minZ) / CELL);
    const sc = d.x > 0 ? 1 : -1, sr = d.z > 0 ? 1 : -1;
    const dtc = Math.abs(CELL * ix), dtr = Math.abs(CELL * iz);
    let tc = d.x === 0 ? Infinity : ((c + (d.x > 0 ? 1 : 0)) * CELL + this.minX - o.x) * ix;
    let tr = d.z === 0 ? Infinity : ((r + (d.z > 0 ? 1 : 0)) * CELL + this.minZ - o.z) * iz;
    let enter = 0;

    while (enter <= best) {
      if (c >= 0 && r >= 0 && c < this.cols && r < this.rows) {
        const cell = this.cells[r * this.cols + c]!;
        for (let k = 0; k < cell.length; k++) {
          const i = cell[k]!;
          if (this.stamp[i] === id) continue;
          this.stamp[i] = id;
          const b = this.boxes[i]!;
          let t0x = (b.x0 - o.x) * ix, t1x = (b.x1 - o.x) * ix;
          if (d.x === 0) { if (o.x <= b.x0 || o.x >= b.x1) continue; t0x = -Infinity; t1x = Infinity; }
          if (t0x > t1x) { const t = t0x; t0x = t1x; t1x = t; }
          let t0y = (b.y0 - o.y) * iy, t1y = (b.y1 - o.y) * iy;
          if (d.y === 0) { if (o.y <= b.y0 || o.y >= b.y1) continue; t0y = -Infinity; t1y = Infinity; }
          if (t0y > t1y) { const t = t0y; t0y = t1y; t1y = t; }
          let t0z = (b.z0 - o.z) * iz, t1z = (b.z1 - o.z) * iz;
          if (d.z === 0) { if (o.z <= b.z0 || o.z >= b.z1) continue; t0z = -Infinity; t1z = Infinity; }
          if (t0z > t1z) { const t = t0z; t0z = t1z; t1z = t; }
          const tn = t0x > t0y ? (t0x > t0z ? t0x : t0z) : (t0y > t0z ? t0y : t0z);
          const tf = Math.min(t1x, t1y, t1z);
          if (tn > tf || tn < 0 || tn >= best) continue;
          best = tn; bestBox = i;
          axis = tn === t0x ? 0 : tn === t0y ? 1 : 2;
        }
      } else if ((sc > 0 ? c >= this.cols : c < 0) || (sr > 0 ? r >= this.rows : r < 0)) {
        break;
      }
      if (tc < tr) { enter = tc; tc += dtc; c += sc; } else { enter = tr; tr += dtr; r += sr; }
      if (enter === Infinity) break;
    }
    if (bestBox < 0) return null;
    return {
      t: best, box: bestBox,
      nx: axis === 0 ? (d.x > 0 ? -1 : 1) : 0,
      ny: axis === 1 ? (d.y > 0 ? -1 : 1) : 0,
      nz: axis === 2 ? (d.z > 0 ? -1 : 1) : 0,
    };
  }

  /** True when nothing solid lies between two points. */
  clear(a: Vec3, b: Vec3): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return true;
    return this.raycast(a, { x: dx / len, y: dy / len, z: dz / len }, len - 0.02) === null;
  }
}
