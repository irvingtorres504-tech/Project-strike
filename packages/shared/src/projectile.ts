import { TICK_DT } from './constants.ts';
import { viewDir, type Vec3 } from './math.ts';
import { THROW } from './powers.ts';
import type { CollisionWorld } from './world.ts';

/**
 * Grenades fly the same way everywhere: the server announces the throw once, and each client
 * steps the same function against the same boxes. Only the moment it goes off is sent again.
 */
export interface Projectile { x: number; y: number; z: number; vx: number; vy: number; vz: number; rest: boolean }

/** Where a grenade leaves the hand and how fast, from the thrower's eye, view and own speed. */
export function launch(eye: Vec3, yaw: number, pitch: number, vx: number, vz: number): Projectile {
  // A little above the crosshair, so a level throw still carries.
  const d = viewDir(yaw, Math.min(1.5, pitch + 0.08));
  return {
    x: eye.x, y: eye.y - 0.08, z: eye.z,
    vx: d.x * THROW.speed + vx * 0.6, vy: d.y * THROW.speed + THROW.lift, vz: d.z * THROW.speed + vz * 0.6,
    rest: false,
  };
}

const R = THROW.radius, SKIN = 1e-3;

/** Move along one axis and report whether something solid was in the way. */
function sweep(w: CollisionWorld, p: Projectile, axis: 'x' | 'y' | 'z', delta: number): boolean {
  if (delta === 0) return false;
  const q0 = { x: p.x - R + SKIN, y: p.y - R + SKIN, z: p.z - R + SKIN };
  const q1 = { x: p.x + R - SKIN, y: p.y + R - SKIN, z: p.z + R - SKIN };
  if (delta > 0) q1[axis] = p[axis] + R + delta; else q0[axis] = p[axis] - R + delta;
  const lo = `${axis}0` as 'x0' | 'y0' | 'z0', hi = `${axis}1` as 'x1' | 'y1' | 'z1';
  let d = delta, hit = false;
  for (const i of w.query(q0.x, q0.y, q0.z, q1.x, q1.y, q1.z)) {
    const b = w.boxes[i]!;
    if (delta > 0) {
      const room = b[lo] - (p[axis] + R);
      if (room > -SKIN * 4 && room < d) { d = Math.max(0, room); hit = true; }
    } else {
      const room = b[hi] - (p[axis] - R);
      if (room < SKIN * 4 && room > d) { d = Math.min(0, room); hit = true; }
    }
  }
  p[axis] += d;
  return hit;
}

/** Advance one tick. Returns the speed of a bounce that happened this tick, or 0. */
export function stepProjectile(w: CollisionWorld, p: Projectile): number {
  if (p.rest) return 0;
  const dt = TICK_DT;
  p.vy -= THROW.gravity * dt;
  let bounce = 0;
  if (sweep(w, p, 'x', p.vx * dt)) { bounce = Math.max(bounce, Math.abs(p.vx)); p.vx *= -THROW.bounce; }
  if (sweep(w, p, 'z', p.vz * dt)) { bounce = Math.max(bounce, Math.abs(p.vz)); p.vz *= -THROW.bounce; }
  if (sweep(w, p, 'y', p.vy * dt)) {
    bounce = Math.max(bounce, Math.abs(p.vy));
    const floor = p.vy < 0;
    p.vy *= -THROW.bounce;
    p.vx *= THROW.friction; p.vz *= THROW.friction;
    if (floor && p.vy < 0.9) {
      p.vy = 0;
      if (Math.hypot(p.vx, p.vz) < 0.35) { p.vx = p.vz = 0; p.rest = true; }
    }
  }
  return bounce > 1 ? bounce : 0;
}
