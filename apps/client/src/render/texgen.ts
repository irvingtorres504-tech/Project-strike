import type { Mat } from '@strike/shared';

/** Procedural surface textures: colour plus height, turned into albedo and normal maps. Runs in a worker. */

export interface TexSpec {
  /** World size of one repeat, in metres. */
  tile: number;
  rough: number;
  metal: number;
  /** Strength of the relief in the normal map. */
  relief: number;
  /** Average linear albedo, used by the light baker for bounced colour. */
  albedo: [number, number, number];
}

export const TEX: Record<Mat, TexSpec> = {
  concrete: { tile: 3, rough: 0.92, metal: 0, relief: 1.6, albedo: [0.3, 0.29, 0.27] },
  asphalt: { tile: 4, rough: 0.95, metal: 0, relief: 1.6, albedo: [0.085, 0.085, 0.088] },
  brick: { tile: 1.92, rough: 0.93, metal: 0, relief: 3.2, albedo: [0.22, 0.1, 0.07] },
  corrugated: { tile: 2, rough: 0.55, metal: 0.35, relief: 5, albedo: [0.24, 0.27, 0.28] },
  steel: { tile: 1.6, rough: 0.5, metal: 0.55, relief: 1.5, albedo: [0.12, 0.13, 0.14] },
  grate: { tile: 0.5, rough: 0.55, metal: 0.6, relief: 4, albedo: [0.12, 0.12, 0.12] },
  wood: { tile: 1.6, rough: 0.8, metal: 0, relief: 2, albedo: [0.24, 0.15, 0.08] },
  crate: { tile: 1, rough: 0.82, metal: 0, relief: 3, albedo: [0.3, 0.2, 0.1] },
  containerRed: { tile: 1.6, rough: 0.6, metal: 0.25, relief: 7, albedo: [0.28, 0.06, 0.035] },
  containerBlue: { tile: 1.6, rough: 0.6, metal: 0.25, relief: 7, albedo: [0.04, 0.12, 0.24] },
  containerGreen: { tile: 1.6, rough: 0.6, metal: 0.25, relief: 7, albedo: [0.06, 0.16, 0.1] },
  containerYellow: { tile: 1.6, rough: 0.6, metal: 0.25, relief: 7, albedo: [0.42, 0.25, 0.04] },
  plaster: { tile: 3.2, rough: 0.94, metal: 0, relief: 1.8, albedo: [0.5, 0.4, 0.28] },
  plasterDark: { tile: 3.2, rough: 0.92, metal: 0, relief: 1.8, albedo: [0.3, 0.24, 0.17] },
  sand: { tile: 5, rough: 0.98, metal: 0, relief: 2.2, albedo: [0.46, 0.34, 0.2] },
  sandstone: { tile: 2.4, rough: 0.95, metal: 0, relief: 3, albedo: [0.42, 0.3, 0.18] },
  tile: { tile: 2, rough: 0.6, metal: 0, relief: 1.6, albedo: [0.26, 0.28, 0.27] },
  hazard: { tile: 1.2, rough: 0.7, metal: 0.1, relief: 0.8, albedo: [0.35, 0.24, 0.04] },
  rust: { tile: 1.8, rough: 0.88, metal: 0.25, relief: 2.4, albedo: [0.2, 0.09, 0.04] },
  olive: { tile: 1.8, rough: 0.72, metal: 0.2, relief: 1.2, albedo: [0.11, 0.12, 0.06] },
  canvas: { tile: 1.6, rough: 0.97, metal: 0, relief: 1.6, albedo: [0.32, 0.26, 0.16] },
  rubber: { tile: 0.6, rough: 0.9, metal: 0, relief: 1.6, albedo: [0.02, 0.02, 0.02] },
  glow: { tile: 1, rough: 0.5, metal: 0, relief: 0, albedo: [0.9, 0.85, 0.7] },
  glass: { tile: 1, rough: 0.12, metal: 0.4, relief: 0, albedo: [0.03, 0.05, 0.06] },
};

const hash = (x: number, y: number, s: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 2147483647 - 58);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** Value noise that repeats every `p` cells, so textures tile. */
function vnoise(x: number, y: number, p: number, s: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const x0 = mod(xi, p), x1 = mod(xi + 1, p), y0 = mod(yi, p), y1 = mod(yi + 1, p);
  const a = hash(x0, y0, s), b = hash(x1, y0, s), c = hash(x0, y1, s), d = hash(x1, y1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(u: number, v: number, p: number, oct: number, s: number): number {
  let y = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { y += vnoise(u * p, v * p, p, s + i) * a; n += a; a *= 0.5; p *= 2; }
  return y / n;
}
const smooth = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Thin dark lines where noise crosses its middle: cracks and scratches. */
const ridge = (u: number, v: number, p: number, s: number, w: number): number => {
  const line = 1 - Math.abs(fbm(u, v, p, 6, s) - 0.5) / w;
  // Broken into short runs, otherwise the lines close into loops.
  return line <= 0 ? 0 : line * smooth(0.54, 0.66, fbm(u, v, p + 1, 2, s + 40));
};

type Out = [r: number, g: number, b: number, h: number];
type Shade = (u: number, v: number, o: Out) => void;

const tint = (o: Out, r: number, g: number, b: number, k: number): void => { o[0] += (r - o[0]) * k; o[1] += (g - o[1]) * k; o[2] += (b - o[2]) * k; };
const mul = (o: Out, k: number): void => { o[0] *= k; o[1] *= k; o[2] *= k; };

const container = (r: number, g: number, b: number, seed: number): Shade => (u, v, o) => {
  // Trapezoid ribs, five per repeat.
  const x = mod(u * 5, 1), rib = smooth(0.08, 0.22, x) * (1 - smooth(0.58, 0.72, x));
  const wear = fbm(u, v, 6, 5, seed), streak = fbm(u * 1, v * 0.12, 24, 3, seed + 9);
  o[0] = r; o[1] = g; o[2] = b; o[3] = rib * 0.8 + wear * 0.05;
  mul(o, 0.72 + 0.26 * rib + (wear - 0.5) * 0.3);
  tint(o, 0.34, 0.17, 0.09, smooth(0.6, 0.76, wear * 0.62 + streak * 0.42) * 0.85);
  tint(o, 0.8, 0.8, 0.78, ridge(u, v, 5, seed + 4, 0.006) * 0.25);
};

const plaster = (r: number, g: number, b: number, seed: number): Shade => (u, v, o) => {
  const a = fbm(u, v, 3, 5, seed), fine = fbm(u, v, 48, 2, seed + 3), crack = ridge(u, v, 3, seed + 6, 0.005);
  o[0] = r; o[1] = g; o[2] = b; o[3] = 0.6 + (fine - 0.5) * 0.24 + a * 0.2;
  mul(o, 0.82 + a * 0.3 + (fine - 0.5) * 0.1);
  // Weathered patches and faint trowel marks.
  tint(o, r * 0.72, g * 0.68, b * 0.62, smooth(0.5, 0.74, fbm(u, v, 2, 5, seed + 21)) * 0.45);
  mul(o, 0.96 + fbm(u * 0.25, v, 32, 2, seed + 31) * 0.08);
  mul(o, 1 - crack * 0.16); o[3] -= crack * 0.09;
};

const SHADE: Record<Mat, Shade> = {
  concrete: (u, v, o) => {
    const a = fbm(u, v, 3, 5, 1), fine = fbm(u, v, 64, 2, 7), crack = ridge(u, v, 2, 13, 0.006);
    const seam = Math.min(mod(u * 2, 1), 1 - mod(u * 2, 1), mod(v * 2, 1), 1 - mod(v * 2, 1)) < 0.008 ? 1 : 0;
    const pore = hash(Math.floor(u * 256), Math.floor(v * 256), 3) > 0.985 ? 1 : 0;
    const c = 0.56 + (a - 0.5) * 0.3 + (fine - 0.5) * 0.12;
    o[0] = c; o[1] = c * 0.985; o[2] = c * 0.95; o[3] = 0.7 + (fine - 0.5) * 0.22 + (a - 0.5) * 0.12;
    mul(o, 1 - seam * 0.42 - crack * 0.2 - pore * 0.2); o[3] -= seam * 0.55 + crack * 0.16 + pore * 0.35;
  },
  asphalt: (u, v, o) => {
    const grit = vnoise(u * 170, v * 170, 170, 5), g2 = hash(Math.floor(u * 220), Math.floor(v * 220), 9), a = fbm(u, v, 3, 5, 17);
    const crack = ridge(u, v, 2, 23, 0.007);
    let c = 0.27 + (grit - 0.5) * 0.12 + (a - 0.5) * 0.14 + (g2 > 0.94 ? 0.12 : 0);
    const patch = smooth(0.62, 0.64, fbm(u, v, 2, 2, 31));
    c *= 1 - patch * 0.24;
    o[0] = c; o[1] = c; o[2] = c * 1.03; o[3] = 0.5 + (grit - 0.5) * 0.7 + patch * 0.05;
    mul(o, 1 - crack * 0.5); o[3] -= crack * 0.5;
    // Damp stains.
    tint(o, 0.1, 0.105, 0.115, smooth(0.63, 0.75, fbm(u, v, 4, 4, 41)) * 0.5);
  },
  brick: (u, v, o) => {
    const rows = 24, cols = 8, row = Math.floor(v * rows), off = (row % 2) * 0.5;
    const x = mod(u * cols + off, 1), y = mod(v * rows, 1), id = hash(Math.floor(mod(u * cols + off, cols)), row, 3);
    const e = Math.min(x * 3, (1 - x) * 3, y, 1 - y), m = smooth(0.07, 0.17, e), n = fbm(u, v, 24, 3, 5);
    const k = 0.74 + id * 0.42 + (n - 0.5) * 0.3;
    o[0] = 0.52 * k; o[1] = 0.3 * k; o[2] = 0.23 * k; o[3] = 0.35 + m * (0.5 + id * 0.12) + (n - 0.5) * 0.24;
    if (id > 0.9) tint(o, 0.2, 0.15, 0.14, 0.6);
    tint(o, 0.5, 0.47, 0.43, (1 - m) * 0.85);
    mul(o, 0.82 + fbm(u, v, 2, 4, 19) * 0.36);
    tint(o, 0.16, 0.15, 0.14, smooth(0.62, 0.85, fbm(u, v * 0.3, 6, 4, 29)) * 0.5);
  },
  corrugated: (u, v, o) => {
    const r = 0.5 + 0.5 * Math.cos(u * 12 * Math.PI * 2), n = fbm(u, v, 5, 5, 7), st = fbm(u, v * 0.1, 30, 3, 11);
    o[0] = 0.5; o[1] = 0.535; o[2] = 0.54; o[3] = r * 0.7 + n * 0.05;
    mul(o, 0.72 + r * 0.24 + (n - 0.5) * 0.3);
    const seam = mod(v, 1) < 0.012 ? 1 : 0;
    mul(o, 1 - seam * 0.5); o[3] -= seam * 0.2;
    tint(o, 0.36, 0.2, 0.12, smooth(0.55, 0.78, st * 0.7 + n * 0.35) * 0.7);
  },
  steel: (u, v, o) => {
    const x = mod(u * 2, 1), y = mod(v * 2, 1), n = fbm(u, v, 6, 5, 3), s = ridge(u, v, 7, 5, 0.004);
    const seam = Math.min(x, 1 - x, y, 1 - y) < 0.012 ? 1 : 0;
    const rv = Math.hypot(Math.min(x, 1 - x) - 0.06, Math.min(y, 1 - y) - 0.06) < 0.018 ? 1 : 0;
    const c = 0.36 + (n - 0.5) * 0.18;
    o[0] = c; o[1] = c * 1.03; o[2] = c * 1.07; o[3] = 0.5 + rv * 0.4 - seam * 0.5 + (n - 0.5) * 0.08;
    mul(o, 1 - seam * 0.45); tint(o, 0.6, 0.62, 0.64, s * 0.4);
    tint(o, 0.32, 0.2, 0.13, smooth(0.62, 0.8, n) * 0.5);
  },
  grate: (u, v, o) => {
    const x = mod(u * 8, 1), y = mod(v * 4, 1), bar = x < 0.3 || y < 0.14 ? 1 : 0, n = fbm(u, v, 8, 3, 3);
    const c = bar ? 0.38 + (n - 0.5) * 0.2 : 0.055;
    o[0] = c * 1.02; o[1] = c; o[2] = c * 0.97; o[3] = bar * 0.8;
  },
  wood: (u, v, o) => {
    const p = Math.floor(u * 6), x = mod(u * 6, 1), id = hash(p, 1, 5);
    const g = fbm(u * 1 + id, v * 0.09 + id, 48, 4, 3), k = 0.72 + id * 0.3 + (g - 0.5) * 0.65;
    o[0] = 0.56 * k; o[1] = 0.42 * k; o[2] = 0.28 * k; o[3] = 0.6 + (g - 0.5) * 0.4;
    if (x < 0.035 || x > 0.965) { mul(o, 0.35); o[3] = 0.1; }
  },
  crate: (u, v, o) => {
    const e = Math.min(u, v, 1 - u, 1 - v), frame = e < 0.11;
    const diag = Math.abs(u - v) < 0.075 && !frame, along = frame ? (Math.min(u, 1 - u) < Math.min(v, 1 - v) ? u : v) : diag ? (u - v) * 1.4 : u;
    const across = frame ? (Math.min(u, 1 - u) < Math.min(v, 1 - v) ? v : u) : diag ? (u + v) * 0.5 : v;
    const plank = Math.floor(u * 7), id = frame ? 0.55 : diag ? 0.45 : hash(plank, 2, 5);
    const g = fbm(along + id, across * 0.12 + id, 40, 4, 9), k = 0.76 + id * 0.24 + (g - 0.5) * 0.55;
    o[0] = 0.64 * k; o[1] = 0.49 * k; o[2] = 0.31 * k; o[3] = (frame ? 0.85 : diag ? 0.8 : 0.45) + (g - 0.5) * 0.16;
    if (!frame && !diag) { const x = mod(u * 7, 1); if (x < 0.05 || x > 0.95) { mul(o, 0.45); o[3] = 0.15; } }
    if ((frame && Math.abs(e - 0.105) < 0.008) || (!frame && Math.abs(Math.abs(u - v) - 0.08) < 0.007)) mul(o, 0.5);
    for (const [nx, ny] of [[0.055, 0.055], [0.945, 0.055], [0.055, 0.945], [0.945, 0.945]] as const) if (Math.hypot(u - nx, v - ny) < 0.012) { tint(o, 0.2, 0.2, 0.2, 0.9); o[3] = 0.95; }
    mul(o, 0.85 + fbm(u, v, 3, 3, 13) * 0.28);
  },
  containerRed: container(0.62, 0.23, 0.17, 3),
  containerBlue: container(0.2, 0.38, 0.54, 17),
  containerGreen: container(0.25, 0.43, 0.34, 29),
  containerYellow: container(0.78, 0.58, 0.2, 37),
  plaster: plaster(0.8, 0.7, 0.55, 5),
  plasterDark: plaster(0.63, 0.54, 0.43, 43),
  sand: (u, v, o) => {
    const warp = fbm(u, v, 3, 3, 5) * 0.12, rip = 0.5 + 0.5 * Math.sin((v + warp) * Math.PI * 2 * 26 + u * Math.PI * 4);
    const a = fbm(u, v, 4, 5, 11), g = hash(Math.floor(u * 400), Math.floor(v * 400), 7), area = smooth(0.42, 0.62, fbm(u, v, 2, 3, 23));
    const k = 0.86 + (a - 0.5) * 0.3 + (g - 0.5) * 0.12 + (rip - 0.5) * 0.09 * area;
    o[0] = 0.77 * k; o[1] = 0.65 * k; o[2] = 0.47 * k; o[3] = 0.4 + rip * 0.24 * area + (a - 0.5) * 0.3 + (g - 0.5) * 0.12;
    if (g > 0.996) mul(o, 0.65);
  },
  sandstone: (u, v, o) => {
    const rows = 6, row = Math.floor(v * rows), off = hash(row, 0, 5) * 0.9, cols = 3;
    const x = mod(u * cols + off, 1), y = mod(v * rows, 1), id = hash(Math.floor(mod(u * cols + off, cols)), row, 7);
    const e = Math.min(x * 2, (1 - x) * 2, y, 1 - y), m = smooth(0.015, 0.075, e), n = fbm(u, v, 12, 5, 3), band = fbm(u * 0.2, v, 40, 2, 9);
    const k = 0.78 + id * 0.22 + (n - 0.5) * 0.34 + (band - 0.5) * 0.12;
    o[0] = 0.74 * k; o[1] = 0.6 * k; o[2] = 0.43 * k; o[3] = m * 0.7 + (n - 0.5) * 0.4;
    mul(o, 0.62 + m * 0.38);
  },
  tile: (u, v, o) => {
    const x = mod(u * 4, 1), y = mod(v * 4, 1), c = (Math.floor(u * 4) + Math.floor(v * 4)) % 2, id = hash(Math.floor(u * 4), Math.floor(v * 4), 3);
    const g = Math.min(x, 1 - x, y, 1 - y) < 0.018 ? 1 : 0, n = fbm(u, v, 4, 5, 5);
    const k = (c ? 0.6 : 0.5) + (id - 0.5) * 0.08 + (n - 0.5) * 0.24;
    o[0] = k * 0.96; o[1] = k; o[2] = k * 0.97; o[3] = g ? 0.2 : 0.7 + (id - 0.5) * 0.06;
    if (g) mul(o, 0.5);
    tint(o, 0.24, 0.21, 0.17, smooth(0.6, 0.78, n) * 0.55);
  },
  hazard: (u, v, o) => {
    const s = mod((u + v) * 3, 1) < 0.5, n = fbm(u, v, 6, 5, 7);
    if (s) { o[0] = 0.85; o[1] = 0.62; o[2] = 0.13; } else { o[0] = 0.12; o[1] = 0.12; o[2] = 0.12; }
    o[3] = 0.6; mul(o, 0.8 + (n - 0.5) * 0.4);
    const w = smooth(0.58, 0.64, n); tint(o, 0.42, 0.41, 0.39, w * 0.8); o[3] -= w * 0.4;
  },
  rust: (u, v, o) => {
    const n = fbm(u, v, 5, 6, 3), m = fbm(u, v, 16, 4, 11);
    o[0] = 0.47; o[1] = 0.28; o[2] = 0.18; o[3] = n * 0.6 + m * 0.3;
    mul(o, 0.6 + n * 0.8); tint(o, 0.65, 0.38, 0.18, smooth(0.52, 0.72, m) * 0.6);
    tint(o, 0.28, 0.3, 0.32, smooth(0.6, 0.66, fbm(u, v, 4, 4, 23)) * 0.75);
  },
  olive: (u, v, o) => {
    const n = fbm(u, v, 4, 5, 3), s = ridge(u, v, 8, 7, 0.005);
    o[0] = 0.37; o[1] = 0.39; o[2] = 0.27; o[3] = 0.5 + (n - 0.5) * 0.14;
    mul(o, 0.84 + (n - 0.5) * 0.4); tint(o, 0.6, 0.58, 0.5, s * 0.5); tint(o, 0.45, 0.38, 0.27, smooth(0.56, 0.78, n) * 0.45);
  },
  canvas: (u, v, o) => {
    // Heavy cloth: soft folds and faint threads, too fine to shimmer.
    const w = fbm(u, v * 0.25, 64, 2, 3) * 0.5 + fbm(u * 0.25, v, 64, 2, 7) * 0.5, n = fbm(u, v, 3, 5, 5);
    const k = 0.8 + (w - 0.5) * 0.24 + (n - 0.5) * 0.24;
    o[0] = 0.66 * k; o[1] = 0.58 * k; o[2] = 0.43 * k; o[3] = w * 0.5 + n * 1.4;
  },
  rubber: (u, v, o) => {
    const n = fbm(u, v, 16, 3, 5), t = mod(u * 12, 1) < 0.25 ? 0 : 1; const c = 0.1 + n * 0.06;
    o[0] = c; o[1] = c; o[2] = c; o[3] = t * 0.6;
  },
  glow: (_u, _v, o) => { o[0] = 1; o[1] = 0.93; o[2] = 0.8; o[3] = 0.5; },
  glass: (u, v, o) => { const n = fbm(u, v, 3, 3, 5); o[0] = 0.14 + n * 0.05; o[1] = 0.2 + n * 0.05; o[2] = 0.23 + n * 0.05; o[3] = 0.5; },
};

export function generateTexture(mat: Mat, size: number): { albedo: Uint8Array<ArrayBuffer>; normal: Uint8Array<ArrayBuffer> } {
  const albedo = new Uint8Array(size * size * 4), normal = new Uint8Array(size * size * 4), h = new Float32Array(size * size);
  const shade = SHADE[mat], o: Out = [0, 0, 0, 0];
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++, i++) {
      shade((x + 0.5) / size, (y + 0.5) / size, o);
      albedo[i * 4] = Math.max(0, Math.min(255, o[0] * 255));
      albedo[i * 4 + 1] = Math.max(0, Math.min(255, o[1] * 255));
      albedo[i * 4 + 2] = Math.max(0, Math.min(255, o[2] * 255));
      albedo[i * 4 + 3] = 255;
      h[i] = o[3];
    }
  }
  const k = TEX[mat].relief * (size / 512) * 1.4;
  for (let y = 0, i = 0; y < size; y++) {
    const up = ((y + 1) % size) * size, dn = ((y + size - 1) % size) * size;
    for (let x = 0; x < size; x++, i++) {
      const nx = (h[y * size + ((x + size - 1) % size)]! - h[y * size + ((x + 1) % size)]!) * k, ny = (h[dn + x]! - h[up + x]!) * k;
      const l = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      normal[i * 4] = (nx * l * 0.5 + 0.5) * 255; normal[i * 4 + 1] = (ny * l * 0.5 + 0.5) * 255; normal[i * 4 + 2] = (l * 0.5 + 0.5) * 255; normal[i * 4 + 3] = 255;
    }
  }
  return { albedo, normal };
}
