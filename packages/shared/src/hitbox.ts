import { bodyHeight } from './sim.ts';
import type { Vec3 } from './math.ts';
import type { HitZone } from './weapons.ts';

/** Pose needed to place a player's hitboxes. */
export interface Pose { x: number; y: number; z: number; yaw: number; crouch: number }

export interface BodyHit { t: number; zone: HitZone }

/** Vertical cylinder test. Returns entry distance or Infinity. */
function rayCylinder(o: Vec3, d: Vec3, cx: number, cz: number, r: number, y0: number, y1: number): number {
  const ox = o.x - cx, oz = o.z - cz;
  const a = d.x * d.x + d.z * d.z;
  let tn = 0, tf = Infinity;
  if (a > 1e-12) {
    const b = ox * d.x + oz * d.z;
    const c = ox * ox + oz * oz - r * r;
    const disc = b * b - a * c;
    if (disc < 0) return Infinity;
    const q = Math.sqrt(disc);
    tn = (-b - q) / a; tf = (-b + q) / a;
  } else if (ox * ox + oz * oz > r * r) return Infinity;
  if (Math.abs(d.y) > 1e-9) {
    let a0 = (y0 - o.y) / d.y, a1 = (y1 - o.y) / d.y;
    if (a0 > a1) { const t = a0; a0 = a1; a1 = t; }
    tn = Math.max(tn, a0); tf = Math.min(tf, a1);
  } else if (o.y < y0 || o.y > y1) return Infinity;
  return tn > tf || tf < 0 ? Infinity : Math.max(0, tn);
}

function raySphere(o: Vec3, d: Vec3, cx: number, cy: number, cz: number, r: number): number {
  const ox = o.x - cx, oy = o.y - cy, oz = o.z - cz;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const q = Math.sqrt(disc);
  if (-b + q < 0) return Infinity;
  return Math.max(0, -b - q);
}

export const HEAD_RADIUS = 0.155;

export function headCenter(p: Pose): Vec3 {
  const h = bodyHeight(p.crouch);
  // The head leans forward of the spine and hunches less than the body, matching the visual model.
  const lean = 0.06 + 0.1 * p.crouch;
  return { x: p.x - Math.sin(p.yaw) * lean, y: p.y + h - 0.16 + 0.1 * p.crouch, z: p.z - Math.cos(p.yaw) * lean };
}

/** Nearest body part hit by a normalized ray within `maxT`, or null. */
export function rayPlayer(o: Vec3, d: Vec3, maxT: number, p: Pose): BodyHit | null {
  const h = bodyHeight(p.crouch);
  // Cheap reject against a bounding sphere.
  const my = p.y + h / 2;
  if (raySphere(o, d, p.x, my, p.z, h / 2 + 0.35) > maxT) return null;

  const c = headCenter(p);
  const hip = p.y + h * 0.5;
  const neck = p.y + h - 0.3 + 0.1 * p.crouch;
  const th = raySphere(o, d, c.x, c.y, c.z, HEAD_RADIUS);
  const tb = rayCylinder(o, d, p.x, p.z, 0.29, hip, neck);
  const tl = rayCylinder(o, d, p.x, p.z, 0.24, p.y, hip);
  // The head wins ties so a shot grazing both counts as a headshot.
  if (th <= tb + 0.12 && th <= tl && th < maxT) return { t: th, zone: 'head' };
  if (tb <= tl && tb < maxT) return { t: tb, zone: 'body' };
  if (tl < maxT) return { t: tl, zone: 'legs' };
  return null;
}
