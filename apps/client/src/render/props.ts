import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { rng, type MapDef, type Prop } from '@strike/shared';
import type { MeshBuilder } from './meshBuilder.ts';
import type { SignAtlas } from './signs.ts';

const at = (x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): Matrix4 =>
  new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz)), new Vector3(1, 1, 1));
/** Matrix that points local +Y from one point to another. */
function along(a: Vector3, b: Vector3): Matrix4 {
  const d = b.clone().sub(a).normalize();
  return new Matrix4().compose(a, new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d), new Vector3(1, 1, 1));
}

type Of<K extends Prop['kind']> = Extract<Prop, { kind: K }>;
type Draw<K extends Prop['kind']> = (b: MeshBuilder, p: Of<K>, signs: SignAtlas) => void;

const DRAW: { [K in Prop['kind']]: Draw<K> } = {
  container(b, p) {
    const m = at(p.x, p.y, p.z, p.axis === 'x' ? 0 : Math.PI / 2), L = 3.03, W = 1.22, H = 2.6;
    b.box(p.mat, -L + 0.04, 0.14, -W + 0.04, L - 0.04, H - 0.05, W - 0.04, { m });
    // Corner posts and rails.
    for (const x of [-L, L - 0.14]) for (const z of [-W, W - 0.12]) b.box(p.mat, x, 0, z, x + 0.14, H, z + 0.12, { m });
    for (const z of [-W, W - 0.09]) for (const y of [0, H - 0.12]) b.box(p.mat, -L + 0.14, y, z, L - 0.14, y + 0.12, z + 0.09, { m, skip: 'ew' });
    // Doors with locking bars on one end.
    b.box(p.mat, L - 0.05, 0.12, -0.02, L + 0.004, H - 0.12, 0.02, { m });
    for (const z of [-0.85, -0.35, 0.35, 0.85]) {
      b.box('steel', L - 0.02, 0.1, z - 0.022, L + 0.035, H - 0.1, z + 0.022, { m });
      b.box('steel', L, 1.05, z - 0.02, L + 0.05, 1.1, z + (z > 0 ? -0.2 : 0.2) + 0.02, { m });
    }
  },
  barrel(b, p) {
    b.cylinder(p.mat, at(p.x, p.y, p.z, p.x * 3), 0.28, 0.28, 0.88, 16);
    for (const y of [0, 0.29, 0.58, 0.84]) b.cylinder(p.mat, at(p.x, p.y + y, p.z), 0.297, 0.297, 0.045, 16);
    b.cylinder('steel', at(p.x + 0.12, p.y + 0.88, p.z), 0.035, 0.035, 0.02, 8);
  },
  truck(b, p) {
    const m = at(p.x, 0, p.z, (p.axis === 'x' ? 0 : -Math.PI / 2) + (p.dir < 0 ? Math.PI : 0));
    b.box('steel', -3.5, 0.62, -0.75, 3.4, 0.86, 0.75, { m });
    // Cargo bed with a ribbed cover.
    b.box('wood', -3.6, 0.86, -1.2, 1.5, 0.98, 1.2, { m });
    b.box(p.mat, -3.6, 0.98, -1.2, 1.5, 1.7, 1.2, { m });
    b.box('canvas', -3.56, 1.7, -1.16, 1.46, 2.86, 1.16, { m });
    for (const x of [-3.5, -2.3, -1.1, 0.1, 1.3]) b.box('canvas', x - 0.05, 1.7, -1.2, x + 0.05, 2.93, 1.2, { m });
    // Cab: bonnet, cabin and windscreen.
    b.box(p.mat, 1.7, 0.7, -1.1, 2.75, 2.35, 1.1, { m });
    b.box(p.mat, 2.75, 0.7, -1.05, 3.6, 1.5, 1.05, { m });
    b.box('glass', 2.72, 1.55, -0.95, 2.775, 2.22, 0.95, { m });
    for (const z of [-1.115, 1.1]) b.box('glass', 1.95, 1.55, z, 2.55, 2.18, z + 0.015, { m });
    b.box('steel', 3.55, 0.55, -1.1, 3.72, 0.82, 1.1, { m });
    b.box('rubber', 3.6, 0.92, -0.55, 3.62, 1.36, 0.55, { m });
    for (const z of [-0.85, 0.65]) b.box('glow', 3.59, 1.02, z, 3.63, 1.22, z + 0.2, { m });
    for (const x of [-2.8, -1.7, 2.6]) for (const s of [-1, 1]) {
      const w = m.clone().multiply(at(x, 0.48, s * 0.86, 0, Math.PI / 2)).multiply(at(0, s > 0 ? -0.04 : -0.24, 0));
      b.cylinder('rubber', w, 0.48, 0.48, 0.28, 18);
      b.cylinder('steel', w.clone().multiply(at(0, s > 0 ? -0.0 : -0.012, 0)), 0.22, 0.22, 0.292, 12);
    }
    b.box('steel', 0.3, 0.45, -1.1, 1.3, 0.85, -0.76, { m });
  },
  tank(b, p) {
    const m = at(p.x, p.y, p.z);
    b.cylinder(p.mat, m, p.r, p.r, p.h * 0.88, 26);
    b.cylinder(p.mat, at(p.x, p.y + p.h * 0.88, p.z), p.r, p.r * 0.55, p.h * 0.08, 26);
    b.cylinder(p.mat, at(p.x, p.y + p.h * 0.96, p.z), p.r * 0.55, p.r * 0.2, p.h * 0.04, 26);
    for (const y of [0.05, 0.3, 0.58, 0.84]) b.cylinder('steel', at(p.x, p.y + p.h * y, p.z), p.r + 0.03, p.r + 0.03, 0.07, 26);
    // Ladder.
    const x = p.x + p.r + 0.06;
    for (const z of [-0.2, 0.2]) b.box('steel', x, p.y + 0.1, p.z + z - 0.02, x + 0.04, p.y + p.h * 0.9, p.z + z + 0.02);
    for (let y = 0.35; y < p.h * 0.88; y += 0.32) b.box('steel', x, p.y + y, p.z - 0.2, x + 0.03, p.y + y + 0.03, p.z + 0.2);
  },
  sandbags(b, p) {
    const dx = p.x1 - p.x0, dz = p.z1 - p.z0, long = dx > dz, L = long ? dx : dz, W = long ? dz : dx;
    const rows = Math.round(p.h / 0.21), r = rng(Math.round(p.x0 * 31 + p.z0 * 17) + 5), rh = p.h / rows;
    for (let j = 0; j < rows; j++) {
      const count = Math.max(1, Math.round(L / 0.55)), bl = L / count, off = j % 2 ? bl / 2 : 0;
      for (let i = 0; i < count + (off ? 1 : 0); i++) {
        const a0 = Math.max(0, i * bl - off), a1 = Math.min(L, (i + 1) * bl - off);
        if (a1 - a0 < 0.05) continue;
        const cx = p.x0 + (long ? (a0 + a1) / 2 : W / 2), cz = p.z0 + (long ? W / 2 : (a0 + a1) / 2);
        const m = at(cx, j * rh, cz, (long ? 0 : Math.PI / 2) + (r() - 0.5) * 0.09, 0, (r() - 0.5) * 0.05);
        const hl = (a1 - a0) / 2 - 0.008, hw = W / 2 + (r() - 0.5) * 0.05;
        // Two stacked slabs with a wider middle read as a filled bag.
        b.box('canvas', -hl, rh * 0.18, -hw, hl, rh * 0.8, hw, { m });
        b.box('canvas', -hl + 0.05, 0, -hw + 0.06, hl - 0.05, rh * 0.99, hw - 0.06, { m, skip: 'b' });
      }
    }
  },
  barrier(b, p) {
    const m = at(p.x, 0, p.z, p.axis === 'x' ? 0 : Math.PI / 2);
    b.box('concrete', -1.1, 0, -0.3, 1.1, 0.2, 0.3, { m, skip: 'b' });
    b.box('concrete', -1.1, 0.2, -0.2, 1.1, 0.42, 0.2, { m, skip: 'b' });
    b.box('concrete', -1.1, 0.42, -0.12, 1.1, 0.95, 0.12, { m, skip: 'b' });
    b.box('hazard', -1.0, 0.62, 0.12, 1.0, 0.8, 0.126, { m }); b.box('hazard', -1.0, 0.62, -0.126, 1.0, 0.8, -0.12, { m });
  },
  lamp(b, p) {
    b.box('steel', p.x - 0.42, p.y - 0.12, p.z - 0.13, p.x + 0.42, p.y, p.z + 0.13);
    b.box('glow', p.x - 0.37, p.y - 0.15, p.z - 0.085, p.x + 0.37, p.y - 0.118, p.z + 0.085);
  },
  pipe(b, p) {
    const a = new Vector3(p.x0, p.y0, p.z0), c = new Vector3(p.x1, p.y1, p.z1), len = a.distanceTo(c), m = along(a, c);
    b.cylinder(p.mat, m, p.r, p.r, len, 10);
    for (let d = 0.6; d < len; d += 2.4) b.cylinder('steel', m.clone().multiply(at(0, d, 0)), p.r * 1.35, p.r * 1.35, 0.08, 10);
  },
  sign(b, p, signs) { signs.draw(b, p); },
  rail(b, p) {
    const a = new Vector3(p.x0, p.y, p.z0), c = new Vector3(p.x1, p.y, p.z1), len = a.distanceTo(c);
    for (const h of [0.52, 0.98]) b.cylinder('hazard', along(a.clone().setY(p.y + h), c.clone().setY(p.y + h)), 0.026, 0.026, len, 7);
    const posts = Math.max(1, Math.round(len / 1.4));
    for (let i = 0; i <= posts; i++) {
      const q = a.clone().lerp(c, i / posts);
      b.cylinder('steel', at(q.x, p.y, q.z), 0.024, 0.024, 1, 7);
    }
  },
  dish(b, p) {
    b.box('concrete', p.x - 1.1, p.y, p.z - 1.1, p.x + 1.1, p.y + 0.35, p.z + 1.1);
    b.box('olive', p.x - 0.8, p.y + 0.35, p.z - 0.8, p.x + 0.8, p.y + 1.5, p.z + 0.8);
    b.cylinder('steel', at(p.x, p.y + 1.5, p.z), 0.3, 0.2, 2.3, 14);
    const m = at(p.x, p.y + 4.1, p.z, 0.7, 0.75);
    b.cylinder('plaster', m, 0.25, 1.4, 0.45, 26, false);
    b.cylinder('plaster', m.clone().multiply(at(0, 0.45, 0)), 1.4, 2.3, 0.45, 26, false);
    b.cylinder('steel', m.clone().multiply(at(0, 0.02, 0)), 0.24, 1.38, 0.44, 26, false, true);
    b.cylinder('steel', m.clone().multiply(at(0, 0.46, 0)), 1.38, 2.28, 0.44, 26, false, true);
    b.cylinder('steel', m.clone().multiply(at(0, 0.02, 0)), 0.09, 0.03, 1.9, 8);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      b.cylinder('steel', m.clone().multiply(along(new Vector3(Math.cos(a) * 1.9, 0.75, Math.sin(a) * 1.9), new Vector3(0, 1.9, 0))), 0.022, 0.022, 2.2, 6);
    }
  },
  drone(b, p) {
    const m = at(p.x, 0, p.z), M = (x: number, y: number, z: number, ry = 0, rx = 0, rz = 0) => m.clone().multiply(at(x, y, z, ry, rx, rz));
    // Fuselage along X, nose towards -X.
    b.cylinder('olive', M(-2.4, 1.25, 0, 0, 0, -Math.PI / 2), 0.44, 0.38, 4.6, 16);
    b.cylinder('olive', M(-2.4, 1.25, 0, 0, 0, Math.PI / 2), 0.44, 0.16, 0.75, 16);
    b.cylinder('olive', M(2.2, 1.25, 0, 0, 0, -Math.PI / 2), 0.38, 0.12, 0.95, 16);
    b.box('olive', -0.55, 1.22, -4.2, 0.55, 1.32, 4.2, { m });
    b.box('hazard', -0.55, 1.215, 3.7, 0.55, 1.325, 4.15, { m }); b.box('hazard', -0.55, 1.215, -4.15, 0.55, 1.325, -3.7, { m });
    for (const s of [-1, 1]) b.box('olive', 2.3, 1.2, -0.04, 2.95, 2.0, 0.04, { m: M(0, 0, 0).multiply(at(0, 1.25, 0, 0, s * 0.75)).multiply(at(0, -1.25, 0)) });
    b.cylinder('rubber', M(3.12, 1.25, 0, 0, 0, -Math.PI / 2), 0.05, 0.05, 0.14, 8);
    b.box('steel', 3.2, 0.72, -0.03, 3.24, 1.78, 0.03, { m });
    b.cylinder('glass', M(-2.55, 0.78, 0), 0.17, 0.2, 0.2, 14);
    for (const [x, z] of [[-1.9, 0], [0.9, -0.75], [0.9, 0.75]] as const) {
      b.cylinder('steel', M(x, 0.28, z), 0.035, 0.035, 0.75, 8);
      b.cylinder('rubber', M(x, 0.24, z - 0.06, 0, Math.PI / 2), 0.24, 0.24, 0.12, 14);
    }
    b.cylinder('steel', M(-0.4, 1.02, -1.9, 0, 0, -Math.PI / 2), 0.09, 0.09, 0.9, 10); b.cylinder('steel', M(-0.4, 1.02, 1.9, 0, 0, -Math.PI / 2), 0.09, 0.09, 0.9, 10);
  },
  rack(b, p) {
    const { x0, x1, z0, z1, h } = p, long = x1 - x0 > z1 - z0, L = long ? x1 - x0 : z1 - z0, D = long ? z1 - z0 : x1 - x0;
    const m = at((x0 + x1) / 2, 0, (z0 + z1) / 2, long ? 0 : Math.PI / 2), r = rng(Math.round(x0 * 13 + z0 * 7) + 91);
    const bays = Math.max(1, Math.round(L / 1.8));
    for (let i = 0; i <= bays; i++) for (const z of [-D / 2, D / 2 - 0.06]) {
      const x = -L / 2 + (L * i) / bays;
      b.box('steel', Math.min(x, L / 2 - 0.06), 0, z, Math.min(x + 0.06, L / 2), h, z + 0.06, { m });
    }
    const shelves = Math.max(2, Math.round(h / 1)), sh = h / shelves;
    for (let j = 0; j <= shelves; j++) {
      const y = Math.min(h - 0.06, j * sh + 0.08);
      b.box('hazard', -L / 2, y, -D / 2, L / 2, y + 0.05, D / 2, { m });
      if (j === shelves) break;
      // Goods fill the shelf front to back, so what looks open is never really see-through.
      let x = -L / 2 + 0.1;
      while (x < L / 2 - 0.25) {
        const w = Math.min(L / 2 - 0.08 - x, 0.4 + r() * 0.75), t = sh * (0.55 + r() * 0.32) - 0.08, mats = ['crate', 'wood', 'steel', 'olive', 'crate', 'containerBlue'] as const;
        const mat = mats[Math.floor(r() * mats.length)]!;
        b.box(mat, x, y + 0.05, -D / 2 + 0.07, x + w - 0.05, y + 0.05 + t, D / 2 - 0.07, { m, fit: mat === 'crate' });
        x += w;
      }
      b.box('rubber', -L / 2 + 0.06, y + 0.05, -0.02, L / 2 - 0.06, y + sh - 0.02, 0.02, { m });
    }
  },
  rock(b, p) {
    const r = rng(p.seed * 7919);
    // Overlapping tilted slabs: a weathered outcrop.
    for (let i = 0; i < 6; i++) {
      const s = p.s * (0.95 - i * 0.09), h = p.h * (0.4 + (i / 6) * 0.62), a = r() * Math.PI;
      const m = at(p.x + (r() - 0.5) * p.s * 0.5, -0.1, p.z + (r() - 0.5) * p.s * 0.5, a, (r() - 0.5) * 0.24, (r() - 0.5) * 0.24);
      b.cylinder('sandstone', m, s * 0.95, s * (0.45 + r() * 0.25), h, 6 + Math.floor(r() * 3));
    }
  },
  tarp(b, p) {
    const w = p.x1 - p.x0, d = p.z1 - p.z0;
    for (const [x, z] of [[p.x0, p.z0], [p.x1, p.z0], [p.x0, p.z1], [p.x1, p.z1]] as const) b.cylinder('steel', at(x, 0, z), 0.035, 0.03, p.y + 0.05, 8);
    // Sagging cloth in strips, drawn from both sides.
    const N = 6;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const sag = (s: number, t: number) => p.y - Math.sin(Math.PI * s) * Math.sin(Math.PI * t) * 0.42;
      const P = (a: number, c: number) => new Vector3(p.x0 + (w * a) / N, sag(a / N, c / N), p.z0 + (d * c) / N);
      const a = P(i, j + 1), u = P(i + 1, j + 1).sub(a), v = P(i, j).sub(a), n = u.clone().cross(v).normalize();
      b.quad('canvas', new Matrix4(), a, u, v, n, [i, j, i + 1, j + 1]);
      const a2 = P(i, j).setY(sag(i / N, j / N) - 0.012), u2 = P(i + 1, j).sub(P(i, j)), v2 = P(i, j + 1).sub(P(i, j));
      b.quad('canvas', new Matrix4(), a2, u2, v2, n.clone().negate(), [i, j, i + 1, j + 1]);
    }
  },
  backdrop(b, p) {
    const g = b.grid; b.grid = 6;
    b.box(p.mat, p.x - p.sx / 2, p.y, p.z - p.sz / 2, p.x + p.sx / 2, p.y + p.sy, p.z + p.sz / 2, { skip: 'b' });
    if (p.mat !== 'sandstone' && p.sy > 6) {
      // Rows of unlit windows keep distant blocks from reading as plain boxes.
      for (let y = p.y + 2.4; y < p.y + p.sy - 2; y += 3.4) {
        b.box('glass', p.x - p.sx / 2 + 1.4, y, p.z - p.sz / 2 - 0.04, p.x + p.sx / 2 - 1.4, y + 1.2, p.z + p.sz / 2 + 0.04, { skip: 'tbew' });
        b.box('glass', p.x - p.sx / 2 - 0.04, y, p.z - p.sz / 2 + 1.4, p.x + p.sx / 2 + 0.04, y + 1.2, p.z + p.sz / 2 - 1.4, { skip: 'tbns' });
      }
      b.box('steel', p.x - p.sx / 2 - 0.2, p.y + p.sy, p.z - p.sz / 2 - 0.2, p.x + p.sx / 2 + 0.2, p.y + p.sy + 0.4, p.z + p.sz / 2 + 0.2, { skip: 'b' });
    }
    b.grid = g;
  },
  stack(b, p) {
    b.cylinder('brick', at(p.x, 0, p.z), p.r, p.r * 0.72, p.h, 18);
    b.cylinder('concrete', at(p.x, p.h - 1.4, p.z), p.r * 0.82, p.r * 0.8, 0.8, 18);
    b.cylinder('containerRed', at(p.x, p.h - 5, p.z), p.r * 0.8, p.r * 0.78, 1.5, 18);
  },
};

/** Turn a map definition into renderable geometry. */
export function buildGeometry(def: MapDef, b: MeshBuilder, signs: SignAtlas): void {
  b.inProp = 0;
  for (const x of def.boxes) {
    if (x.hidden) continue;
    // Undersides resting on the ground can never be seen.
    b.box(x.mat, x.x0, x.y0, x.z0, x.x1, x.y1, x.z1, { side: x.side, fit: x.fit, skip: x.y0 <= 0 && x.y0 > -0.3 ? 'b' : '' });
  }
  b.inProp = 1;
  for (const p of def.props) (DRAW[p.kind] as Draw<typeof p.kind>)(b, p as never, signs);
}
