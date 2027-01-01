import { inZone, Phase, TICK_RATE, type Hotspot, type Spawn, type Team, type ZoneSnap } from '@strike/shared';
import type { Mode } from './mode.ts';
import type { Player } from './player.ts';
import type { Room } from './room.ts';
import { NOBODY, secs } from './rules.ts';
import { baseSpawn, distanceTo, sees } from './spawns.ts';

/** Nobody comes back closer than this to an enemy if it can be helped. */
const CLEARANCE = 18;
/** Beyond this distance a player says nothing about who holds a part of the map. */
const REACH = 45;

/** Hotspot: two teams fight over one zone at a time. Holding it alone scores a point every second. */
export class HotspotMode implements Mode {
  readonly zone: ZoneSnap = { index: 0, holder: 'none', moves: 0 };
  /** Tick at which the match went live. */
  private since = 0;
  /** The whole team is being placed at once, at home. */
  private opening = false;

  constructor(private readonly room: Room) { this.reset(); }

  get target(): number { return this.room.options.hotspotGoal; }
  reset(): void { Object.assign(this.zone, { index: 0, holder: 'none', moves: secs(this.room.rules.zoneSeconds) }); }

  private get active(): Hotspot | undefined { return this.room.map.def.hotspots[this.zone.index]; }

  step(): void {
    const { room, zone } = this;
    const ready = room.deployed('attackers').length > 0 && room.deployed('defenders').length > 0;
    if (room.phase < Phase.Freeze) return room.stepWarmup(ready, () => this.startMatch());
    if (!ready) return room.abandon();
    room.respawnWaiting();

    const inside = { attackers: 0, defenders: 0, none: 0 }, at = this.active;
    for (const p of room.players.values()) if (at && this.isInside(p, at)) inside[p.team]++;
    const { attackers: a, defenders: d } = inside;
    zone.holder = a && d ? 'contested' : a ? 'attackers' : d ? 'defenders' : 'none';

    const t = room.tick - this.since, stay = secs(room.rules.zoneSeconds);
    if (at && t % TICK_RATE === 0 && (zone.holder === 'attackers' || zone.holder === 'defenders')) this.scorePoint(zone.holder, at);
    if (room.scoreA >= room.goal || room.scoreD >= room.goal || room.phaseOver) return this.finish();
    if (t % stay === 0) this.moveZone();
    zone.moves = stay - (t % stay);
  }

  private isInside(p: Player, z: Hotspot): boolean { return p.alive && inZone(z, p.sim.x, p.sim.y, p.sim.z); }

  private startMatch(): void {
    const { room } = this;
    room.startMatch(this.target);
    this.reset();
    this.since = room.tick;
    room.setPhase(Phase.Live, room.rules.hotspotSeconds);
    this.opening = true;
    room.respawnEveryone();
    this.opening = false;
  }

  private scorePoint(team: Team, at: Hotspot): void {
    const { room } = this;
    if (team === 'attackers') room.scoreA++; else room.scoreD++;
    for (const p of room.players.values()) if (p.team === team && this.isInside(p, at)) p.score++;
    room.markDirty();
  }

  private moveZone(): void {
    this.zone.index = (this.zone.index + 1) % Math.max(1, this.room.map.def.hotspots.length);
    this.zone.holder = 'none';
    this.room.broadcast({ k: 'zone', i: this.zone.index });
  }

  private finish(): void {
    const { scoreA, scoreD } = this.room;
    this.room.finishMatch(scoreA > scoreD ? 'attackers' : scoreD > scoreA ? 'defenders' : 'none', NOBODY);
  }

  /** Where the team is stronger, away from enemies and out of their sight, and never on top of the zone. */
  spawnPoint(p: Player): Spawn {
    const { room } = this, { spawns } = room.map.def, home = spawns[p.team === 'attackers' ? 'attackers' : 'defenders'];
    if (room.phase !== Phase.Live || this.opening) return baseSpawn(room, p);
    const others = room.list().filter((q) => q !== p && q.alive), base = home[0]!, at = this.active;
    let best: Spawn | null = null, top = -Infinity;
    for (const s of [...home, ...spawns.deathmatch]) {
      if (at && inZone(at, s.x, s.y + 0.1, s.z)) continue;
      // Home counts as one more teammate, so a team that was wiped out still has a side of its own.
      let score = Math.random() * 5 + Math.max(0, 1 - Math.hypot(base.x - s.x, base.z - s.z) / REACH) * 10;
      for (const q of others) {
        const d = distanceTo(q, s), pull = Math.max(0, 1 - d / REACH) * 10;
        if (d < 0.9) score -= 500;
        if (q.team === p.team) { score += pull; continue; }
        score -= pull;
        if (d < CLEARANCE) score -= 60 + (CLEARANCE - d) * 5;
        if (sees(room, q, s)) score -= 40;
      }
      if (score > top) { top = score; best = s; }
    }
    return best ?? baseSpawn(room, p);
  }
}
