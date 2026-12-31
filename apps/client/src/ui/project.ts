/** Where things in the world fall on the screen, for the marks drawn on top of the picture. */

export interface Eye { x: number; y: number; z: number; yaw: number; pitch: number; roll: number; /** Vertical, in degrees. */ fov: number }
export interface Mark {
  x: number; y: number;
  /** Metres from the eye. */
  dist: number;
  /** False when the place is out of view and the mark was moved to the edge. */
  inside: boolean;
}

/**
 * Project a point onto a screen of `w` by `h` pixels. Whatever falls outside an oval `mx` and `my` pixels in from the
 * edges slides along it, on the side to turn to. The oval keeps clear of the panels in the corners.
 */
export function project(eye: Eye, w: number, h: number, p: { x: number; y: number; z: number }, mx: number, my: number): Mark {
  const dx = p.x - eye.x, dy = p.y - eye.y, dz = p.z - eye.z;
  const sy = Math.sin(eye.yaw), cy = Math.cos(eye.yaw), sp = Math.sin(eye.pitch), cp = Math.cos(eye.pitch);
  const flat = -dx * sy - dz * cy;
  const right = dx * cy - dz * sy, ahead = flat * cp + dy * sp, up = dy * cp - flat * sp;
  const cr = Math.cos(eye.roll), sr = Math.sin(eye.roll);
  let x = right * cr + up * sr, y = right * sr - up * cr;
  const front = ahead > 0.05;
  if (front) { const f = h / 2 / Math.tan((eye.fov * Math.PI) / 360) / ahead; x *= f; y *= f; }
  const out = Math.hypot(x / (w / 2 - mx), y / (h / 2 - my)), inside = front && out <= 1;
  // Exactly behind there is no side to turn to: point down.
  if (!inside) { if (out < 1e-6) { x = 0; y = h / 2 - my; } else { x /= out; y /= out; } }
  return { x: w / 2 + x, y: h / 2 + y, dist: Math.hypot(dx, dy, dz), inside };
}