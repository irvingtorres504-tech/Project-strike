import {
  ABILITIES, AEGIS, AIRSTRIKE, ARMOR_MAX, clamp, ECLIPSE, EMBER, eyeOf, FLASH, FRAG, HEALTH_MAX, NADES, SMOKE, SONAR, stepProjectile, viewDir,
  type AbilityId, type GameEvent, type NadeId, type PowerId, type Projectile, type Throw, type Vec3,
} from '@strike/shared';
import type { Player } from './player.ts';
import type { Room, Source } from './room.ts';
import { NOBODY, r2, secs } from './rules.ts';

interface Nade extends Projectile { id: number; kind: NadeId; src: Source; thrown: number; at: number }
interface Strike { bombs: Vec3[]; landed: number; first: number; src: Source }

const point = (v: Vec3): [number, number, number] => [r2(v.x), r2(v.y), r2(v.z)];
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** Grenades and airstrikes on their way, and what streak abilities and crate powers do besides moving their user. */
export class Powers {
  private readonly nades: Nade[] = [];
  private readonly strikes: Strike[] = [];

  constructor(private readonly room: Room) {}

  /** Call everything off: nothing thrown in one round may land in the next. */
  clear(): void { this.nades.length = this.strikes.length = 0; }

  step(): void {
    const { room } = this;
    for (let i = this.nades.length - 1; i >= 0; i--) {
      const n = this.nades[i]!;
      // The announcement gives the position at the tick of the throw, so the flight starts one tick later.
      if (room.tick > n.thrown) stepProjectile(room.map.move, n);
      if (room.tick < n.at) continue;
      this.nades.splice(i, 1);
      this.goOff(n);
    }
    for (let i = this.strikes.length - 1; i >= 0; i--) {
      const s = this.strikes[i]!;
      while (s.landed < s.bombs.length && room.tick >= s.first + secs(s.landed * AIRSTRIKE.every)) {
        const at = s.bombs[s.landed++]!;
        room.broadcast({ k: 'blast', at: point(at) });
        room.blast({ x: at.x, y: at.y + 0.3, z: at.z }, s.src, 'airstrike', AIRSTRIKE);
      }
      if (s.landed === s.bombs.length) this.strikes.splice(i, 1);
    }
  }

  /* ---------------- Grenades ---------------- */

  throwNade(p: Player, t: Throw): void {
    const { room } = this, id = room.nextId(), { tick } = room;
    // Rounded here as well, so every client steps exactly the same flight.
    const x = r3(t.from.x), y = r3(t.from.y), z = r3(t.from.z), vx = r3(t.from.vx), vy = r3(t.from.vy), vz = r3(t.from.vz);
    this.nades.push({ id, kind: t.nade, x, y, z, vx, vy, vz, rest: false, src: room.source(p), thrown: tick, at: tick + secs(NADES[t.nade].fuse) });
    this.announce(p, (who) => ({ k: 'nade', id, n: t.nade, p: who, seq: t.seq, t: tick, o: [x, y, z], v: [vx, vy, vz] }));
  }

  private goOff(n: Nade): void {
    const { room } = this;
    room.broadcast({ k: 'boom', id: n.id, n: n.kind, at: point(n) });
    if (n.kind === 'frag') room.blast(n, n.src, 'frag', FRAG, FRAG.selfMult);
    if (n.kind === 'flash') this.flash(n);
    if (n.kind === 'smoke') room.items.addCloud('smoke', n, SMOKE.radius, SMOKE.seconds, n.src);
  }

  private flash(at: Vec3): void {
    const { room } = this;
    for (const p of room.players.values()) {
      if (!p.alive || room.tick < p.shieldUntil) continue;
      const eye = eyeOf(p.sim), dx = at.x - eye.x, dy = at.y - eye.y, dz = at.z - eye.z, d = Math.hypot(dx, dy, dz);
      if (d > FLASH.radius || !room.map.rays.clear(at, eye)) continue;
      const v = viewDir(p.yaw, p.pitch), facing = d > 0.01 ? (dx * v.x + dy * v.y + dz * v.z) / d : 1;
      // Full strength within about fifty degrees of the crosshair, a flicker from behind.
      const seen = 0.1 + 0.9 * clamp((facing + 0.1) / 0.7, 0, 1);
      const amount = seen * (1 - 0.6 * (d / FLASH.radius));
      room.emit(p, { k: 'flashed', amount: r2(amount), seconds: r2(FLASH.seconds * amount) });
    }
  }

  /* ---------------- Streak abilities ---------------- */

  ability(p: Player, id: AbilityId): void {
    const { room } = this, until = room.tick + secs(ABILITIES[id].seconds);
    if (id === 'phantom') {
      p.cloakUntil = until;
      return room.emit(p, { k: 'ability', p: p.idx, a: id });
    }
    if (id === 'aegis') { p.overshield = AEGIS.shield; p.overshieldUntil = until; }
    if (id === 'recon') this.reveal(p, Infinity, until);
    if (id === 'airstrike') return this.callStrike(p);
    room.broadcast({ k: 'ability', p: p.idx, a: id });
  }

  private callStrike(p: Player): void {
    const { room } = this, aim = this.aim(p, AIRSTRIKE.range), dir = viewDir(p.yaw, 0);
    const at = point(this.topOf(aim.x, aim.z) ?? aim), bombs: Vec3[] = [];
    for (let i = 0; i < AIRSTRIKE.bombs; i++) {
      const along = (i - (AIRSTRIKE.bombs - 1) / 2) * AIRSTRIKE.spacing;
      const b = this.topOf(aim.x + dir.x * along, aim.z + dir.z * along);
      if (b) bombs.push(b);
    }
    p.shieldUntil = 0;
    this.strikes.push({ bombs, landed: 0, first: room.tick + secs(AIRSTRIKE.delay), src: room.source(p) });
    this.announce(p, (who) => ({ k: 'ability', p: who, a: 'airstrike', at, yaw: r3(p.yaw % (Math.PI * 2)) }));
  }

  /** The highest solid surface at a spot, or null beyond the edge of the map. */
  private topOf(x: number, z: number): Vec3 | null {
    const h = this.room.map.rays.raycast({ x: x + 0.007, y: 200, z: z + 0.007 }, { x: 0, y: -1, z: 0 }, 300);
    return h && { x, y: 200 - h.t, z };
  }

  /** Show every enemy within range to the player and their team. In modes without teams nobody else learns anything. */
  private reveal(p: Player, range: number, until: number): void {
    const { room } = this, src = room.source(p), { x, y, z } = p.sim, who: number[] = [];
    for (const q of room.players.values()) {
      if (q !== p && room.harms(src, q) && Math.hypot(q.sim.x - x, q.sim.y - y, q.sim.z - z) <= range) who.push(q.idx);
    }
    for (const q of room.players.values()) if (q === p || room.sameSide(p, q)) room.emit(q, { k: 'reveal', who, until });
  }

  /* ---------------- Crate powers ---------------- */

  power(p: Player, id: PowerId): void {
    const { room } = this;
    if (id === 'mend') {
      if (p.hp >= HEALTH_MAX && p.armor >= ARMOR_MAX) { p.sim.power = id; p.sim.powerN++; return; }
      p.hp = HEALTH_MAX; p.armor = ARMOR_MAX;
    }
    if (id === 'sonar') this.reveal(p, SONAR.radius, room.tick + secs(SONAR.seconds));
    if (id === 'eclipse' || id === 'ember') {
      const def = id === 'ember' ? EMBER : ECLIPSE, aim = this.aim(p, def.range);
      if (id === 'ember') p.shieldUntil = 0;
      room.items.addCloud(id === 'ember' ? 'fire' : 'eclipse', aim, def.radius, def.seconds, room.source(p));
      const at = point({ x: aim.x, y: room.floorUnder(aim), z: aim.z });
      return id === 'ember' ? this.announce(p, (who) => ({ k: 'power', p: who, w: id, at })) : room.broadcast({ k: 'power', p: p.idx, w: id, at });
    }
    room.broadcast({ k: 'power', p: p.idx, w: id });
  }

  /** Something that may kill from afar. While kills are secret, nobody else is told whose it is. */
  private announce(p: Player, e: (who: number) => GameEvent): void {
    this.room.emit(p, e(p.idx));
    this.room.broadcast(e(this.room.mode.secret ? NOBODY : p.idx), p);
  }

  /** The point a player is aiming at, a hand's width off whatever is there, kept inside the map. */
  private aim(p: Player, range: number): Vec3 {
    const { rays, def } = this.room.map, eye = eyeOf(p.sim), d = viewDir(p.yaw, p.pitch);
    const t = Math.max(0, (rays.raycast(eye, d, range)?.t ?? range) - 0.25);
    const hx = def.size.x - 0.5, hz = def.size.z - 0.5;
    return { x: clamp(eye.x + d.x * t, -hx, hx), y: eye.y + d.y * t, z: clamp(eye.z + d.z * t, -hz, hz) };
  }
}
