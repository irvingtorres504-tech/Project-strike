import { clamp, SMOKE, TICK_RATE, type CloudItem, type CollisionWorld, type Vec3 } from '@strike/shared';

/** Metres over which the view goes from clear to murky at the edge of a cloud. */
const EDGE = 1;
const COLOR: Record<CloudItem['kind'], string> = { smoke: '#9aa0a4', eclipse: '#120d20', fire: '#ff8a3a' };

/** Fire burns on the floor, so nobody is ever looking through it. */
const hides = (c: CloudItem): boolean => c.kind !== 'fire';

/** Radius of a cloud at a server tick: it swells quickly, then keeps its size. */
export function cloudRadius(c: CloudItem, tick: number): number {
  const left = 1 - clamp((tick - c.from) / (SMOKE.grow * TICK_RATE), 0, 1);
  return c.r * (1 - left * left);
}

/** 1 while a cloud stands, falling to 0 during its last second. */
export const cloudDensity = (c: CloudItem, tick: number): number => clamp((c.until - tick) / TICK_RATE, 0, 1);

const roofs = new WeakMap<CloudItem, number>();
/** Height at which the ceiling over a cloud stops it, so smoke in one storey is not seen in the next. */
function roofOf(c: CloudItem, rays: CollisionWorld): number {
  let y = roofs.get(c);
  if (y === undefined) { y = c.y + 1.2 + (rays.raycast({ x: c.x, y: c.y + 1.2, z: c.z }, { x: 0, y: 1, z: 0 }, 20)?.t ?? 20); roofs.set(c, y); }
  return y;
}

/** How deep inside a cloud an eye is, from 0 to 1, and what colour it sees there. */
export function fogAt(clouds: CloudItem[], eye: Vec3, tick: number, rays: CollisionWorld): { amount: number; color: string } {
  let amount = 0, color = COLOR.smoke;
  for (const c of clouds) {
    const inside = cloudRadius(c, tick) - Math.hypot(eye.x - c.x, eye.y - c.y, eye.z - c.z);
    if (!hides(c) || inside <= 0 || eye.y < c.y || eye.y > roofOf(c, rays)) continue;
    const k = Math.min(1, inside / EDGE) * cloudDensity(c, tick);
    if (k > amount) { amount = k; color = COLOR[c.kind]; }
  }
  return { amount, color };
}

/** True when a line of sight runs through enough of a cloud to lose what is behind it. */
export function clouded(clouds: CloudItem[], a: Vec3, b: Vec3, tick: number, rays: CollisionWorld): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  if (len < 1e-6) return false;
  const dx = (b.x - a.x) / len, dy = (b.y - a.y) / len, dz = (b.z - a.z) / len;
  return clouds.some((c) => {
    if (!hides(c) || cloudDensity(c, tick) < 0.5) return false;
    const r = cloudRadius(c, tick), ox = a.x - c.x, oy = a.y - c.y, oz = a.z - c.z;
    const mid = -(ox * dx + oy * dy + oz * dz), disc = r * r - (ox * ox + oy * oy + oz * oz - mid * mid);
    if (disc <= 0) return false;
    // The stretch inside the ball, cut off at the floor and the ceiling.
    let from = Math.max(0, mid - Math.sqrt(disc)), to = Math.min(len, mid + Math.sqrt(disc));
    const low = c.y - a.y, high = roofOf(c, rays) - a.y;
    if (Math.abs(dy) > 1e-6) { from = Math.max(from, Math.min(low / dy, high / dy)); to = Math.min(to, Math.max(low / dy, high / dy)); }
    else if (low > 0 || high < 0) return false;
    return to - from > EDGE;
  });
}
