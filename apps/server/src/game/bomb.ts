import {
  bombAction, BombState, Phase, ROUND, siteAt, viewDir,
  type BombSnap, type RoundReason, type Spawn, type Team,
} from '@strike/shared';
import type { Mode } from './mode.ts';
import type { Player } from './player.ts';
import type { Room } from './room.ts';
import { NOBODY, r2, secs } from './rules.ts';
import { baseSpawn } from './spawns.ts';

const GONE = { state: BombState.None, carrier: NOBODY, x: 0, y: 0, z: 0, timer: 0, progress: 0, actor: NOBODY, blockedPicker: NOBODY, blockedUntil: 0 };

/** Classic Bomb: attackers plant the charge or eliminate the defenders, in rounds, swapping sides once. */
export class BombMode implements Mode {
  readonly bomb: BombSnap & { blockedPicker: number; blockedUntil: number } = { ...GONE };
  /** Ticks into the plant or defuse in progress. */
  private actionTicks = 0;

  constructor(private readonly room: Room) {}

  get target(): number { return this.room.options.roundsToWin; }
  reset(): void { this.clearBomb(); }
  spawnPoint(p: Player): Spawn { return baseSpawn(this.room, p); }

  step(): void {
    this.stepBomb();
    const { room } = this;
    const ready = room.deployed('attackers').length > 0 && room.deployed('defenders').length > 0;
    if (room.phase < Phase.Freeze) return room.stepWarmup(ready, () => this.startMatch());
    // Leaving after the deciding round does not undo the match.
    const decided = room.phase === Phase.RoundEnd && Math.max(room.scoreA, room.scoreD) >= room.goal;
    if (!ready && !decided) return room.abandon();
    switch (room.phase) {
      case Phase.Freeze:
        room.respawnWaiting();
        // A whole side offline means a dropped connection, not a forfeit: hold the round for them.
        if (!this.anyOnline('attackers') || !this.anyOnline('defenders')) room.holdPhase(room.rules.freezeSeconds);
        if (room.phaseOver) {
          this.giveBomb();
          room.setPhase(Phase.Live, room.rules.liveSeconds);
          room.broadcast({ k: 'roundLive' });
        }
        break;
      case Phase.Live:
        if (!this.anyAlive('attackers')) this.endRound('defenders', 'elimination');
        else if (!this.anyAlive('defenders')) this.endRound('attackers', 'elimination');
        else if (room.phaseOver) this.endRound('defenders', 'time');
        break;
      case Phase.Planted:
        this.bomb.timer = Math.max(0, room.phaseEnd - room.tick);
        if (room.phaseOver) this.explode();
        else if (!this.anyAlive('defenders')) this.endRound('attackers', 'elimination');
        break;
      case Phase.RoundEnd:
        if (this.bomb.state === BombState.Planted) this.bomb.timer = Math.max(0, this.bomb.timer - 1);
        if (room.phaseOver) this.nextRound();
        break;
    }
  }

  private anyAlive(team: Team): boolean {
    for (const p of this.room.players.values()) if (p.alive && p.team === team) return true;
    return false;
  }

  private anyOnline(team: Team): boolean { return this.room.deployed(team).some((p) => p.connected); }

  /* ---------------- Rounds ---------------- */

  private startMatch(): void {
    this.room.startMatch(this.target);
    this.beginRound(false);
  }

  private beginRound(swapped: boolean): void {
    const { room } = this;
    this.clearBomb();
    room.beginRound(room.rules.freezeSeconds);
    this.giveBomb();
    room.broadcast({ k: 'roundStart', round: room.round, swapped });
  }

  private endRound(winner: 'attackers' | 'defenders', reason: RoundReason): void {
    const { room } = this;
    if (room.phase === Phase.RoundEnd) return;
    if (winner === 'attackers') room.scoreA++; else room.scoreD++;
    room.setPhase(Phase.RoundEnd, room.rules.endSeconds);
    room.broadcast({ k: 'roundEnd', winner, reason });
  }

  private nextRound(): void {
    const { room } = this, { goal } = room;
    if (room.scoreA >= goal || room.scoreD >= goal) return room.finishMatch(room.scoreA > room.scoreD ? 'attackers' : 'defenders', NOBODY);
    // Sides swap once, after the most rounds that can be played without a winner on either half.
    const swap = room.round === goal - 1;
    if (swap) {
      for (const p of room.players.values()) {
        if (p.team !== 'none') p.team = p.team === 'attackers' ? 'defenders' : 'attackers';
      }
      [room.scoreA, room.scoreD] = [room.scoreD, room.scoreA];
    }
    this.beginRound(swap);
  }

  /* ---------------- The charge ---------------- */

  private clearBomb(): void {
    Object.assign(this.bomb, GONE);
    this.actionTicks = 0;
  }

  /** Hand the charge to a random attacker unless someone already has it. */
  private giveBomb(): void {
    const carriers = this.room.deployed('attackers').filter((p) => p.alive);
    if (this.bomb.state !== BombState.None || !carriers.length) return;
    this.bomb.state = BombState.Carried;
    this.bomb.carrier = carriers[Math.floor(Math.random() * carriers.length)]!.idx;
  }

  useCharge(p: Player): boolean {
    // A key pressed in mid-air is meant for the charge as well. The work begins on landing.
    const b = this.bomb, { grounded } = p.sim, s = grounded ? p.sim : { ...p.sim, grounded: true };
    const meant = bombAction(this.room.map, p.team, p.idx, s, b, this.room.phase) !== null;
    p.using = meant && grounded && (b.actor === NOBODY || b.actor === p.idx || this.actionTicks === 0);
    return meant;
  }

  private carries(p: Player): boolean { return this.bomb.state === BombState.Carried && this.bomb.carrier === p.idx; }

  onDown(p: Player): void { if (this.carries(p)) this.drop(p); }

  throwCharge(p: Player): boolean {
    if (!this.carries(p)) return false;
    const d = viewDir(p.yaw, 0);
    this.bomb.blockedPicker = p.idx;
    this.bomb.blockedUntil = this.room.tick + secs(1.5);
    this.drop(p, d.x * 1.85, d.z * 1.85);
    return true;
  }

  private drop(p: Player, dx = 0, dz = 0): void {
    Object.assign(this.bomb, { state: BombState.Dropped, carrier: NOBODY, ...this.room.settle(p, dx, dz), progress: 0, actor: NOBODY });
    this.actionTicks = 0;
    this.room.broadcast({ k: 'bombDropped' });
  }

  private stepBomb(): void {
    const b = this.bomb, { room } = this;
    if (b.state === BombState.Carried) {
      const c = room.players.get(b.carrier);
      if (c?.alive) { b.x = c.sim.x; b.y = c.sim.y; b.z = c.sim.z; }
    }
    if (b.state === BombState.Dropped && room.phase === Phase.Live) {
      for (const p of room.players.values()) {
        if (!p.alive || p.team !== 'attackers') continue;
        if (p.idx === b.blockedPicker && room.tick < b.blockedUntil) continue;
        if (Math.hypot(p.sim.x - b.x, p.sim.z - b.z) < ROUND.pickupRange && Math.abs(p.sim.y - b.y) < 1.5) {
          b.state = BombState.Carried; b.carrier = p.idx;
          room.broadcast({ k: 'bombPicked', p: p.idx });
          break;
        }
      }
    }

    // Plant and defuse progress belongs to one player at a time and resets when they let go.
    // A late packet must not finish a plant after the round has been decided.
    const open = room.phase === Phase.Live || room.phase === Phase.Planted;
    const busy = !open ? undefined : room.list().find((p) => p.alive && p.using && (b.actor === NOBODY || b.actor === p.idx))
      ?? room.list().find((p) => p.alive && p.using);
    if (!busy) { b.actor = NOBODY; b.progress = 0; this.actionTicks = 0; return; }
    if (b.actor !== busy.idx) { b.actor = busy.idx; this.actionTicks = 0; }
    this.actionTicks++;
    const planting = busy.team === 'attackers';
    const need = secs(planting ? room.rules.plantSeconds : room.rules.defuseSeconds);
    b.progress = Math.min(1, this.actionTicks / need);
    if (this.actionTicks < need) return;
    busy.using = false;
    b.actor = NOBODY; b.progress = 0; this.actionTicks = 0;
    if (planting) this.plant(busy); else this.defuse(busy);
  }

  private plant(p: Player): void {
    const { room } = this, { x, y, z } = p.sim;
    Object.assign(this.bomb, { state: BombState.Planted, carrier: NOBODY, x, y, z, timer: secs(room.rules.bombSeconds) });
    room.setPhase(Phase.Planted, room.rules.bombSeconds);
    room.broadcast({ k: 'bombPlanted', p: p.idx, site: siteAt(room.map.def, x, y, z) ?? 'B' });
  }

  private defuse(p: Player): void {
    this.bomb.state = BombState.Defused;
    this.room.broadcast({ k: 'bombDefused', p: p.idx });
    this.endRound('defenders', 'defused');
  }

  private explode(): void {
    const b = this.bomb, { room } = this;
    b.state = BombState.Exploded;
    room.broadcast({ k: 'bombExploded', at: [r2(b.x), r2(b.y), r2(b.z)] });
    for (const p of room.players.values()) {
      if (!p.alive) continue;
      const d = Math.hypot(p.sim.x - b.x, p.sim.y - b.y, p.sim.z - b.z);
      const dmg = Math.round(ROUND.bombDamage * (1 - d / ROUND.bombRadius));
      if (dmg > 0) {
        const n = Math.hypot(p.sim.x - b.x, p.sim.z - b.z) || 1;
        room.hurt(p, null, { raw: dmg, health: dmg, armor: 0 }, 'body', 'bomb', (p.sim.x - b.x) / n, (p.sim.z - b.z) / n);
      }
    }
    this.endRound('attackers', 'exploded');
  }
}
