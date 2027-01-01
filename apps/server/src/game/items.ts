import {
  CRATE, EMBER, giveNade, giveWeapon, interactionAt, isRoundMode, isSecondary, loseWeapon, Phase, POWER_ORDER, POWERS, ROUND, viewDir,
  type BodyItem, type Cause, type CloudItem, type CloudKind, type CrateItem, type GunId, type GunItem, type Vec3, type WorldItems,
} from '@strike/shared';
import type { Player } from './player.ts';
import type { Room, Source } from './room.ts';
import { r2, secs } from './rules.ts';

const MAX_GUNS = 24;
/** How long a gun lies around in modes with respawns. */
const GUN_SECONDS = 40;
/** Shortest time between two drops or swaps by hand, so nobody can flood a room by hammering the keys. */
const HANDS_SECONDS = 0.13;

interface Gun extends GunItem { mag: number; reserve: number; from: Player; until: number }
interface Cloud extends CloudItem { src: Source }
/** How somebody died, for a detective to work out. `distance` is null when there was no killer to measure to. */
export interface Death { cause: Cause; tick: number; distance: number | null }
export interface Body extends BodyItem { who: Player; death: Death }

/** Everything lying around in a room: dropped guns, supply crates, clouds and fires, and bodies in Impostor mode. */
export class Items implements WorldItems {
  readonly guns: Gun[] = [];
  readonly crates: CrateItem[] = [];
  readonly clouds: Cloud[] = [];
  readonly bodies: Body[] = [];
  /** Clients have yet to be told about a change. */
  changed = false;
  /** Tick of the next delivery, or 0 while the match is not live. */
  private nextCrate = 0;

  constructor(private readonly room: Room) {}

  /** What clients may know: not who dropped a gun or what is left in it, and nothing about how anyone died. */
  view(): WorldItems {
    return {
      guns: this.guns.map(({ id, w, x, y, z, yaw }) => ({ id, w, x, y, z, yaw })),
      crates: this.crates.map(({ id, x, y, z, land }) => ({ id, x, y, z, land })),
      clouds: this.clouds.map(({ id, kind, x, y, z, r, from, until }) => ({ id, kind, x, y, z, r, from, until })),
      bodies: this.bodies.map(({ id, victim, x, y, z, yaw, found }) => ({ id, victim, x, y, z, yaw, found })),
    };
  }

  clear(): void {
    for (const list of [this.guns, this.crates, this.clouds, this.bodies]) {
      if (list.length) this.changed = true;
      list.length = 0;
    }
    this.nextCrate = 0;
  }

  step(): void {
    this.expire(this.guns);
    this.expire(this.clouds);
    this.deliver();
    for (const c of this.clouds) if (c.kind === 'fire') this.burn(c);
    if (this.guns.length && this.room.phase !== Phase.MatchEnd) this.touch();
  }

  private expire(list: { until: number }[]): void {
    for (let i = list.length - 1; i >= 0; i--) {
      if (this.room.tick < list[i]!.until) continue;
      list.splice(i, 1);
      this.changed = true;
    }
  }

  /** The Use key, when there is nothing to plant or defuse. */
  use(p: Player): void {
    const what = interactionAt(this.room.map.rays, p.sim, this, this.room.tick);
    if (what?.kind === 'crate') this.open(p, this.crates.find((c) => c.id === what.id)!);
    if (what?.kind === 'body') this.room.mode.inspect?.(p, this.bodies.find((b) => b.id === what.id)!);
    if (what?.kind === 'gun') {
      const g = this.guns.find((o) => o.id === what.id)!;
      p.handsFree = this.room.tick + secs(HANDS_SECONDS);
      const old = loseWeapon(p.sim, isSecondary(g.w) ? 1 : 0);
      this.take(p, g, true);
      if (old) this.lay(p, old, g, g.yaw);
    }
  }

  /* ---------------- Guns ---------------- */

  /** Throw down the gun in hand. The knife stays. */
  dropHeld(p: Player): void {
    const { slot } = p.sim;
    if (slot === 2) return;
    const gun = loseWeapon(p.sim, slot), d = viewDir(p.yaw, 0);
    if (!gun) return;
    p.handsFree = this.room.tick + secs(HANDS_SECONDS);
    this.lay(p, gun, this.room.settle(p, d.x * 1.85, d.z * 1.85), p.yaw);
  }

  /** What a body leaves behind: the primary, or the secondary if there is none. A step to the side, clear of the charge. */
  dropFrom(p: Player): void {
    const gun = loseWeapon(p.sim, 0) ?? loseWeapon(p.sim, 1);
    if (gun) this.lay(p, gun, this.room.settle(p, Math.cos(p.yaw) * 0.6, -Math.sin(p.yaw) * 0.6), p.yaw + 0.8);
  }

  private lay(from: Player, gun: { w: GunId; mag: number; reserve: number }, at: Vec3, yaw: number): void {
    const { tick } = this.room;
    this.guns.push({
      ...gun, id: this.room.nextId(), x: r2(at.x), y: r2(at.y), z: r2(at.z), yaw: r2(yaw % (Math.PI * 2)),
      from, until: isRoundMode(this.room.options.mode) ? Infinity : tick + secs(GUN_SECONDS),
    });
    if (this.guns.length > MAX_GUNS) this.guns.shift();
    this.changed = true;
  }

  /**
   * An empty slot fills itself from the first gun that fits. Not with one the same player put down: that was left
   * for somebody else, and taking it back needs the Use key.
   */
  private touch(): void {
    for (const p of this.room.players.values()) {
      const s = p.sim;
      if (!p.alive || !p.connected || (s.primary && s.secondary)) continue;
      const g = this.guns.find((o) => !(isSecondary(o.w) ? s.secondary : s.primary) && Math.hypot(s.x - o.x, s.z - o.z) < ROUND.pickupRange
        && Math.abs(s.y - o.y) < 1.5 && o.from !== p);
      // Bring it out if it beats what is in hand, so a primary replaces a pistol but not the other way round.
      if (g) this.take(p, g, (isSecondary(g.w) ? 1 : 0) < s.slot);
    }
  }

  private take(p: Player, g: Gun, draw: boolean): void {
    this.guns.splice(this.guns.indexOf(g), 1);
    giveWeapon(p.sim, g.w, g.mag, g.reserve, draw);
    this.changed = true;
    this.room.broadcast({ k: 'gunTaken', p: p.idx, w: g.w });
  }

  /* ---------------- Supply crates ---------------- */

  private deliver(): void {
    const { room } = this;
    if (room.phase !== Phase.Live && room.phase !== Phase.Planted) { this.nextCrate = 0; return; }
    if (!this.nextCrate) this.nextCrate = room.tick + secs(room.rules.firstCrateSeconds);
    if (room.tick < this.nextCrate) return;
    this.nextCrate = room.tick + secs(room.rules.crateSeconds);
    const free = room.map.def.crates.filter((s) => !this.crates.some((c) => Math.hypot(c.x - s.x, c.z - s.z) < 1));
    if (this.crates.length >= CRATE.max || !free.length) return;
    const { x, y, z } = free[Math.floor(Math.random() * free.length)]!;
    this.crates.push({ id: room.nextId(), x, y, z, land: room.tick + secs(CRATE.fallSeconds) });
    this.changed = true;
    room.broadcast({ k: 'crateDrop', at: [x, y, z] });
  }

  private open(p: Player, c: CrateItem): void {
    this.crates.splice(this.crates.indexOf(c), 1);
    const power = POWER_ORDER[Math.floor(Math.random() * POWER_ORDER.length)]!;
    p.sim.power = power; p.sim.powerN = POWERS[power].uses;
    giveNade(p.sim, 'frag');
    this.changed = true;
    this.room.broadcast({ k: 'crateOpened', p: p.idx, power });
  }

  /* ---------------- Clouds and fires ---------------- */

  /** Fill the air above the floor under a point. */
  addCloud(kind: CloudKind, at: Vec3, r: number, seconds: number, src: Source): void {
    const { tick } = this.room;
    this.clouds.push({ id: this.room.nextId(), kind, x: r2(at.x), y: r2(this.room.floorUnder(at)), z: r2(at.z), r, from: tick, until: tick + secs(seconds), src });
    this.changed = true;
  }

  private burn(c: Cloud): void {
    const { room } = this, age = room.tick - c.from;
    if (age === 0 || age % secs(EMBER.every) !== 0) return;
    for (const p of room.players.values()) {
      const { x, y, z } = p.sim, d = Math.hypot(x - c.x, z - c.z);
      if (d >= c.r || y < c.y - 1 || y > c.y + 2 || !room.harms(c.src, p) || !room.exposed({ x: c.x, y: c.y + 0.4, z: c.z }, p)) continue;
      room.hurt(p, room.creditor(c.src), { raw: EMBER.damage, health: EMBER.damage, armor: 0 }, 'legs', 'fire', (x - c.x) / (d || 1), (z - c.z) / (d || 1));
    }
  }

  /* ---------------- Bodies ---------------- */

  addBody(who: Player, death: Death, found: boolean): void {
    const at = this.room.settle(who);
    this.bodies.push({ id: this.room.nextId(), victim: who.idx, x: r2(at.x), y: r2(at.y), z: r2(at.z), yaw: r2(who.yaw % (Math.PI * 2)), found, who, death });
    this.changed = true;
  }

  removeBodyOf(idx: number): void {
    const i = this.bodies.findIndex((b) => b.victim === idx);
    if (i < 0) return;
    this.bodies.splice(i, 1);
    this.changed = true;
  }
}
