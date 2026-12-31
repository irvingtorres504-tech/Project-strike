import { Matrix4, Vector3 } from 'three';
import type { Mat } from '@strike/shared';
import { TEX } from './texgen.ts';

/** Geometry for one draw call. `points` are the light sample positions matching each vertex. */
export class Bucket {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; idx: number[] = []; points: number[] = []; prop: number[] = [];
  get count(): number { return this.pos.length / 3; }
}

export type BucketId = Mat | 'signs';

const v = new Vector3(), n = new Vector3(), c = new Vector3();
const ID = new Matrix4();

/** Collects static level geometry, one bucket per material, subdivided finely enough to hold baked light. */
export class MeshBuilder {
  readonly buckets = new Map<BucketId, Bucket>();
  /** Longest edge between light samples, in metres. */
  grid = 1;
  inProp = 0;

  bucket(id: BucketId): Bucket {
    let b = this.buckets.get(id);
    if (!b) { b = new Bucket(); this.buckets.set(id, b); }
    return b;
  }

  /** Rectangle from corner `o` along edges `u` and `w`, with UVs interpolated between corners. */
  quad(id: BucketId, m: Matrix4, o: Vector3, u: Vector3, w: Vector3, normal: Vector3, uv: [number, number, number, number]): void {
    const b = this.bucket(id), lu = u.length(), lw = w.length();
    const nu = Math.max(1, Math.ceil(lu / this.grid - 0.01)), nw = Math.max(1, Math.ceil(lw / this.grid - 0.01));
    const base = b.count;
    n.copy(normal).transformDirection(m);
    // Inset keeps samples away from the seams where faces meet.
    const iu = Math.min(0.3, 0.07 / lu), iw = Math.min(0.3, 0.07 / lw);
    for (let j = 0; j <= nw; j++) {
      for (let i = 0; i <= nu; i++) {
        const s = i / nu, t = j / nw;
        v.copy(o).addScaledVector(u, s).addScaledVector(w, t).applyMatrix4(m);
        b.pos.push(v.x, v.y, v.z); b.nor.push(n.x, n.y, n.z);
        b.uv.push(uv[0] + (uv[2] - uv[0]) * s, uv[1] + (uv[3] - uv[1]) * t);
        const si = Math.min(1 - iu, Math.max(iu, s)), ti = Math.min(1 - iw, Math.max(iw, t));
        v.copy(o).addScaledVector(u, si).addScaledVector(w, ti).applyMatrix4(m).addScaledVector(n, 0.03);
        b.points.push(v.x, v.y, v.z); b.prop.push(this.inProp);
      }
    }
    for (let j = 0; j < nw; j++) {
      for (let i = 0; i < nu; i++) {
        const a = base + j * (nu + 1) + i, d = a + nu + 1;
        b.idx.push(a, a + 1, d + 1, a, d + 1, d);
      }
    }
  }

  /** Axis-aligned box in the space of `m`. UVs follow local coordinates unless `fit`. */
  box(mat: Mat, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number,
    o: { m?: Matrix4; side?: Mat; fit?: boolean; skip?: string } = {}): void {
    const m = o.m ?? ID, side = o.side ?? mat, skip = o.skip ?? '';
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    const f = (id: Mat, u0: number, v0: number, u1: number, v1: number): [number, number, number, number] => {
      if (o.fit) return [0, 0, 1, 1];
      const k = 1 / TEX[id].tile;
      return [u0 * k, v0 * k, u1 * k, v1 * k];
    };
    const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
    if (!skip.includes('e')) this.quad(side, m, V(x1, y0, z1), V(0, 0, -dz), V(0, dy, 0), V(1, 0, 0), f(side, -z1, y0, -z0, y1));
    if (!skip.includes('w')) this.quad(side, m, V(x0, y0, z0), V(0, 0, dz), V(0, dy, 0), V(-1, 0, 0), f(side, z0, y0, z1, y1));
    if (!skip.includes('t')) this.quad(mat, m, V(x0, y1, z1), V(dx, 0, 0), V(0, 0, -dz), V(0, 1, 0), f(mat, x0, -z1, x1, -z0));
    if (!skip.includes('b')) this.quad(mat, m, V(x0, y0, z0), V(dx, 0, 0), V(0, 0, dz), V(0, -1, 0), f(mat, x0, z0, x1, z1));
    if (!skip.includes('s')) this.quad(side, m, V(x0, y0, z1), V(dx, 0, 0), V(0, dy, 0), V(0, 0, 1), f(side, x0, y0, x1, y1));
    if (!skip.includes('n')) this.quad(side, m, V(x1, y0, z0), V(-dx, 0, 0), V(0, dy, 0), V(0, 0, -1), f(side, -x1, y0, -x0, y1));
  }

  /** Cylinder or cone frustum along local Y, from y=0 to y=h. */
  cylinder(mat: Mat, m: Matrix4, r0: number, r1: number, h: number, seg = 14, caps = true, inside = false): void {
    const b = this.bucket(mat), k = 1 / TEX[mat].tile, rows = Math.max(1, Math.ceil(h / 1.6));
    const base = b.count, slope = (r0 - r1) / h;
    for (let j = 0; j <= rows; j++) {
      const t = j / rows, r = r0 + (r1 - r0) * t;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a);
        n.set(cs, slope, sn).normalize().transformDirection(m);
        if (inside) n.negate();
        v.set(cs * r, h * t, sn * r).applyMatrix4(m);
        b.pos.push(v.x, v.y, v.z); b.nor.push(n.x, n.y, n.z);
        b.uv.push((i / seg) * Math.PI * 2 * Math.max(r0, r1) * k, h * t * k);
        v.set(cs * r, h * Math.min(0.97, Math.max(0.03, t)), sn * r).applyMatrix4(m).addScaledVector(n, 0.03);
        b.points.push(v.x, v.y, v.z); b.prop.push(this.inProp);
      }
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < seg; i++) {
      const a = base + j * (seg + 1) + i, d = a + seg + 1;
      if (inside) b.idx.push(a, d + 1, d, a, a + 1, d + 1); else b.idx.push(a, d, d + 1, a, d + 1, a + 1);
    }
    if (caps) { this.disc(mat, m, r1, h, 1, seg); this.disc(mat, m, r0, 0, -1, seg); }
  }

  private disc(mat: Mat, m: Matrix4, r: number, y: number, dir: 1 | -1, seg: number): void {
    if (r < 0.005) return;
    const b = this.bucket(mat), k = 1 / TEX[mat].tile, base = b.count;
    n.set(0, dir, 0).transformDirection(m);
    const put = (x: number, z: number): void => {
      v.set(x, y, z).applyMatrix4(m);
      b.pos.push(v.x, v.y, v.z); b.nor.push(n.x, n.y, n.z); b.uv.push(x * k, z * k);
      c.set(x * 0.9, y, z * 0.9).applyMatrix4(m).addScaledVector(n, 0.03);
      b.points.push(c.x, c.y, c.z); b.prop.push(this.inProp);
    };
    put(0, 0);
    for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2; put(Math.cos(a) * r, Math.sin(a) * r); }
    for (let i = 1; i <= seg; i++) b.idx.push(base, dir > 0 ? base + i + 1 : base + i, dir > 0 ? base + i : base + i + 1);
  }
}
