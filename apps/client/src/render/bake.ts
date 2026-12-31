import { loadMap, type MapBox, type MapId, type Vec3 } from '@strike/shared';
import { TEX } from './texgen.ts';

/** Per-vertex indirect light: sky visibility, one bounce of sunlight, and lamps. Runs in workers. */

export interface BakeInput {
  map: MapId;
  /** Sample points, pulled slightly off each vertex so they never start inside a neighbour. */
  points: Float32Array;
  normals: Float32Array;
  /** 1 for prop vertices, which legitimately sit inside their own collision box. */
  inProp: Uint8Array;
}

const RAYS = 40;

/** Cosine-weighted directions around +Z on a golden-angle spiral. */
const DIRS: [number, number, number][] = Array.from({ length: RAYS }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / RAYS), a = i * 2.399963;
  return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)];
});

const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
export function hexLinear(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [lin(((n >> 16) & 255) / 255), lin(((n >> 8) & 255) / 255), lin((n & 255) / 255)];
}

export function bake(input: BakeInput): Float32Array<ArrayBuffer> {
  const { def, rays } = loadMap(input.map);
  const { points, normals, inProp } = input;
  const n = points.length / 3, out = new Float32Array(points.length);
  const sky = def.sky, l = Math.hypot(...sky.sun);
  const sun: Vec3 = { x: sky.sun[0] / l, y: sky.sun[1] / l, z: sky.sun[2] / l };
  const sunC = hexLinear(sky.sunColor).map((c) => c * sky.sunIntensity) as [number, number, number];
  const amb = hexLinear(sky.ambient).map((c) => c * sky.ambientIntensity) as [number, number, number];
  const hor = hexLinear(sky.horizon).map((c) => c * sky.ambientIntensity) as [number, number, number];
  const fill = amb.map((c, i) => c * 0.5 + sunC[i]! * 0.09) as [number, number, number];
  const albedos = rays.boxes.map((b) => TEX[(b as MapBox).mat].albedo);

  for (let i = 0; i < n; i++) {
    const o: Vec3 = { x: points[i * 3]!, y: points[i * 3 + 1]!, z: points[i * 3 + 2]! };
    const nx = normals[i * 3]!, ny = normals[i * 3 + 1]!, nz = normals[i * 3 + 2]!;
    // Prop surfaces sit inside a simpler collision box: start from where the surface would see out.
    if (inProp[i]) for (let s = 0; s < 14 && rays.overlaps(o.x - 0.004, o.y - 0.004, o.z - 0.004, o.x + 0.004, o.y + 0.004, o.z + 0.004); s++) { o.x += nx * 0.12; o.y += ny * 0.12; o.z += nz * 0.12; }
    // Tangent frame.
    const ax = Math.abs(ny) > 0.9 ? 1 : 0, ay = ax ? 0 : 1;
    let tx = ay * nz, ty = -ax * nz, tz = ax * ny - ay * nx;
    const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;

    let r = 0, g = 0, b = 0;
    for (const [dx, dy, dz] of DIRS) {
      const d = { x: tx * dx + bx * dy + nx * dz, y: ty * dx + by * dy + ny * dz, z: tz * dx + bz * dy + nz * dz };
      const hit = rays.raycast(o, d, 70);
      if (!hit) {
        // Open sky: warm near the horizon, cool overhead, dim below it.
        const k = Math.max(0, d.y), s = d.y < 0 ? 0.35 : 1, w = Math.pow(1 - k, 3) * 0.7;
        r += (amb[0] + (hor[0] - amb[0]) * w) * s; g += (amb[1] + (hor[1] - amb[1]) * w) * s; b += (amb[2] + (hor[2] - amb[2]) * w) * s;
        continue;
      }
      const al = albedos[hit.box]!;
      let e = 0;
      const cos = hit.nx * sun.x + hit.ny * sun.y + hit.nz * sun.z;
      if (cos > 0 && hit.t < 30) {
        const p = { x: o.x + d.x * hit.t + hit.nx * 0.02, y: o.y + d.y * hit.t + hit.ny * 0.02, z: o.z + d.z * hit.t + hit.nz * 0.02 };
        if (!rays.raycast(p, sun, 70)) e = cos;
      }
      // Unlit surfaces still pass on light from further bounces we do not trace.
      r += al[0] * (sunC[0] * e + fill[0]); g += al[1] * (sunC[1] * e + fill[1]); b += al[2] * (sunC[2] * e + fill[2]);
    }
    r /= RAYS; g /= RAYS; b /= RAYS;

    for (const lamp of def.lights) {
      const lx = lamp.x - o.x, ly = lamp.y - o.y, lz = lamp.z - o.z, d2 = lx * lx + ly * ly + lz * lz;
      if (d2 > 400) continue;
      const len = Math.sqrt(d2) || 1e-3, cos = (lx * nx + ly * ny + lz * nz) / len;
      if (cos <= 0) continue;
      const e = (1.8 * lamp.power * cos) / (d2 + 1.6) * Math.max(0, 1 - d2 / 400);
      if (e < 0.004 || rays.raycast(o, { x: lx / len, y: ly / len, z: lz / len }, len - 0.05)) continue;
      r += lamp.color[0] * e; g += lamp.color[1] * e; b += lamp.color[2] * e;
    }

    // A structural vertex buried in another solid would leak light; darken it instead.
    const buried = !inProp[i] && rays.overlaps(o.x - 0.005, o.y - 0.005, o.z - 0.005, o.x + 0.005, o.y + 0.005, o.z + 0.005);
    const k = buried ? 0.45 : 1;
    out[i * 3] = r * k + amb[0] * 0.075; out[i * 3 + 1] = g * k + amb[1] * 0.075; out[i * 3 + 2] = b * k + amb[2] * 0.075;
  }
  return out;
}

/** Light arriving at a point from all around, for lighting moving objects. */
export function probe(map: MapId, p: Vec3): number {
  const { rays } = loadMap(map);
  let open = 0;
  const N = 14;
  for (let i = 0; i < N; i++) {
    const y = 1 - (i + 0.5) / N, r = Math.sqrt(1 - y * y), a = i * 2.399963;
    if (!rays.raycast(p, { x: r * Math.cos(a), y, z: r * Math.sin(a) }, 40)) open++;
  }
  return open / N;
}
