import {
  clamp, lerp, NADES, stepProjectile, THROW, TICK_RATE, viewDir, type CollisionWorld, type GameEvent, type NadeId, type Projectile, type Throw, type Vec3,
} from '@strike/shared';
import type { NadeView } from './game.ts';

interface Flight {
  view: NadeView;
  p: Projectile;
  was: Vec3;
  /** Drawn this far from the simulated position: it leaves the hand, not the eye, and corrections ease away. */
  off: Vec3;
  seq: number;
  /** The server has announced it. */
  known: boolean;
  /** Ticks flown, the share of the next one that has passed, and ticks flown per tick of real time. */
  age: number; acc: number; rate: number;
  /** Seconds until it is forgotten if nothing more is heard about it. */
  ttl: number;
}

const fuseTicks = (kind: NadeId): number => Math.round(NADES[kind].fuse * TICK_RATE);

/**
 * Every grenade in the air. Our own start the moment they leave the hand, under a negative number, and take the server's
 * number once it announces them. Everybody else's start from that announcement.
 */
export class Grenades {
  readonly views = new Map<number, NadeView>();
  private flights: Flight[] = [];

  clear(): void { this.flights = []; this.views.clear(); }

  /** Forget the ones the server never heard of: we died before it saw the throw. */
  dropUnknown(): void { for (const f of this.flights.filter((g) => !g.known)) this.drop(f); }

  remove(id: number): void { for (const f of this.flights.filter((g) => g.view.id === id)) this.drop(f); }

  private drop(f: Flight): void {
    this.flights.splice(this.flights.indexOf(f), 1);
    this.views.delete(f.view.id);
  }

  private add(id: number, kind: NadeId, owner: number, p: Projectile, o: Partial<Flight>): void {
    const off = o.off ?? { x: 0, y: 0, z: 0 };
    const view: NadeView = { id, kind, owner, x: p.x + off.x, y: p.y + off.y, z: p.z + off.z, spin: 0 };
    this.flights.push({ view, p, was: { x: p.x, y: p.y, z: p.z }, off, seq: -1, known: true, age: 0, acc: 0, rate: 1, ttl: 0, ...o });
    this.views.set(id, view);
  }

  /** Our own throw, straight from the prediction. Returns false if it is one we were already showing. */
  predict(owner: number, t: Throw, yaw: number, pitch: number): boolean {
    // A correction can take the hand back to just before it let go. Real throws are further apart than this.
    const again = this.flights.find((f) => !f.known && f.age < THROW.seconds * TICK_RATE * 0.8);
    if (again) this.drop(again);
    const d = viewDir(yaw, pitch);
    const off = { x: Math.cos(yaw) * 0.2 + d.x * 0.35, y: -0.16 + d.y * 0.35, z: -Math.sin(yaw) * 0.2 + d.z * 0.35 };
    this.add(-t.seq, t.nade, owner, { ...t.from }, { off, seq: t.seq, known: false, ttl: 1.5 });
    return !again;
  }

  /** The server's word on a throw. `mine` looks for the grenade we are already showing. Returns true if there was one. */
  announce(e: Extract<GameEvent, { k: 'nade' }>, w: CollisionWorld, serverTick: number, mine: boolean): boolean {
    if (this.views.has(e.id)) return true;
    const fuse = fuseTicks(e.n), old = clamp(Math.round(serverTick - e.t), 0, fuse);
    const p: Projectile = { x: e.o[0], y: e.o[1], z: e.o[2], vx: e.v[0], vy: e.v[1], vz: e.v[2], rest: false };
    const fly = (ticks: number): void => { for (let i = 0; i < ticks; i++) stepProjectile(w, p); };
    const waiting = mine ? this.flights.filter((f) => !f.known) : [];
    // The server may skip commands after a hitch, so a throw can come back under a slightly different number.
    const f = waiting.find((g) => g.seq === e.seq) ?? waiting[0];
    // One picked up a moment earlier can take its turn: then we were showing the wrong kind.
    const wrong = f !== undefined && f.view.kind !== e.n;
    if (wrong) this.drop(f);
    if (!f || wrong) {
      fly(old);
      this.add(e.id, e.n, e.p, p, { age: old, ttl: (fuse - old) / TICK_RATE + 2 });
      return wrong;
    }
    // From here on follow the server's numbers, and take as long as it does to get to the end of the fuse.
    fly(f.age);
    f.off.x += f.p.x - p.x; f.off.y += f.p.y - p.y; f.off.z += f.p.z - p.z;
    f.p = p; f.was = { x: p.x, y: p.y, z: p.z };
    f.known = true;
    f.rate = clamp((fuse - f.age) / Math.max(1, fuse - old), 0.5, 1);
    f.ttl = (fuse - old) / TICK_RATE + 2;
    this.views.delete(f.view.id);
    f.view.id = e.id;
    this.views.set(e.id, f.view);
    return true;
  }

  update(dt: number, w: CollisionWorld, bounced: (at: Vec3, speed: number) => void): void {
    for (const f of [...this.flights]) {
      f.ttl -= dt;
      if (f.ttl <= 0) { this.drop(f); continue; }
      const fuse = fuseTicks(f.view.kind);
      for (f.acc += dt * TICK_RATE * f.rate; f.acc >= 1; f.acc--) {
        f.was = { x: f.p.x, y: f.p.y, z: f.p.z };
        if (f.age >= fuse) continue;
        f.age++;
        const hit = stepProjectile(w, f.p);
        if (hit) bounced({ x: f.p.x, y: f.p.y, z: f.p.z }, hit);
      }
      const ease = Math.exp(-dt * 11), v = f.view, { x, y, z } = v;
      f.off.x *= ease; f.off.y *= ease; f.off.z *= ease;
      v.x = lerp(f.was.x, f.p.x, f.acc) + f.off.x; v.y = lerp(f.was.y, f.p.y, f.acc) + f.off.y; v.z = lerp(f.was.z, f.p.z, f.acc) + f.off.z;
      v.spin += Math.hypot(v.x - x, v.y - y, v.z - z);
    }
  }
}
