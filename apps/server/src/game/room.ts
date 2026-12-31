import {
  ARMOR_MAX, bodyHeight, BombState, bombAction, Btn, computeDamage, createSim, DM, encodeSnapshot, eyeHeight, HEALTH_MAX,
  heldWeapon, KNIFE_HEAVY, loadMap, MAX_REWIND_TICKS, moveAxis, pelletDirs, Phase, phaseAllows, PLAYER, rayPlayer,
  RECONNECT, ROUND, SNAPSHOT_EVERY, stepPlayer, TICK_RATE, viewDir, weaponIndex, WEAPONS,
  type BombSnap, type Cmd, type GameEvent, type HitZone, type LoadedMap, type RemoteSnap, type RoomOptions, type RoomState,
  type RoomSummary, type RoundReason, type Shot, type Spawn, type Team, type Vec3, type WeaponId,
} from '@strike/shared';
import { Player, type Sink } from './player.ts';

export interface Rules {
  freezeSeconds: number;
  liveSeconds: number;
  bombSeconds: number;
  endSeconds: number;
  matchEndSeconds: number;
  warmupCountdownSeconds: number;
  plantSeconds: number;
  defuseSeconds: number;
  /** Overrides the room's deathmatch length when set. */
  dmSeconds?: number;
}

export interface MatchPlayerResult { guestId: string; name: string; kills: number; deaths: number; won: boolean }
export interface MatchResult { mode: string; map: string; players: MatchPlayerResult[] }

const secs = (s: number): number => Math.round(s * TICK_RATE);
const NOBODY = 255;

/** One isolated match: its own players, world state, clock and rules. */
export class Room {
  readonly players = new Map<number, Player>();
  map: LoadedMap;
  hostIdx = 0;
  tick = 0;
  phase: Phase = Phase.Warmup;
  scoreA = 0;
  scoreD = 0;
  round = 0;
  /** Rounds that win the match being played, fixed when it starts. */
  private goal = 0;
  /** Tick at which the last connected player went away, or 0. */
  emptySince = 0;
  onMatchEnd: (r: MatchResult) => void = () => {};

  private phaseEnd = 0;
  private readonly rules: Rules;
  private readonly bomb: BombSnap & { planter: number; blockedPicker: number; blockedUntil: number } = {
    state: BombState.None, carrier: NOBODY, x: 0, y: 0, z: 0, timer: 0, progress: 0, actor: NOBODY,
    planter: NOBODY, blockedPicker: NOBODY, blockedUntil: 0,
  };
  private actionTicks = 0;
  private dirty = true;
  /** Send the roster ahead of this tick's events, so clients read them with current teams. */
  private urgent = false;

  constructor(readonly code: string, public options: RoomOptions, rules: Partial<Rules> = {}) {
    this.rules = { ...ROUND, ...rules };
    this.map = loadMap(options.map);
  }

  /* ================================================================ */
  /* Membership                                                        */
  /* ================================================================ */

  get connectedCount(): number { return this.list().filter((p) => p.connected).length; }
  get full(): boolean { return this.players.size >= this.options.maxPlayers; }

  private list(): Player[] { return [...this.players.values()]; }

  join(guestId: string, name: string, sink: Sink): Player | null {
    if (this.full) return null;
    let idx = 0;
    while (this.players.has(idx)) idx++;
    const p = new Player(idx, guestId, this.uniqueName(name), sink);
    p.resetNet(sink);
    this.players.set(idx, p);
    if (this.connectedCount === 1) this.hostIdx = idx;
    this.emptySince = 0;
    // Everyone starts on the smaller side; the lobby lets them switch.
    this.setTeam(p, 'auto');
    this.dirty = true;
    return p;
  }

  private uniqueName(name: string, self?: Player): string {
    const taken = new Set(this.list().filter((p) => p !== self).map((p) => p.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let n = 2; ; n++) {
      const candidate = `${name.slice(0, 13)} ${n}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }

  rename(p: Player, name: string): void {
    p.name = this.uniqueName(name, p);
    this.dirty = true;
  }

  /** Connection lost: keep the slot, and briefly the body, so a hiccup costs nothing. */
  disconnect(p: Player): void {
    if (this.players.get(p.idx) !== p) return;
    p.connected = false;
    p.disconnectedAt = this.tick;
    p.queue = [];
    this.afterDeparture(p);
    this.dirty = true;
  }

  resume(p: Player, sink: Sink): void {
    p.resetNet(sink);
    this.emptySince = 0;
    if (!this.players.get(this.hostIdx)?.connected) this.hostIdx = p.idx;
    this.dirty = true;
  }

  leave(p: Player): void {
    // The seat may have expired and gone to someone else since.
    if (this.players.get(p.idx) !== p) return;
    this.removeBody(p);
    this.players.delete(p.idx);
    this.afterDeparture(p);
    this.dirty = true;
  }

  private afterDeparture(p: Player): void {
    if (this.hostIdx === p.idx) {
      const next = this.list().find((q) => q.connected && q !== p);
      if (next) this.hostIdx = next.idx;
    }
    if (this.connectedCount === 0) this.emptySince = this.tick || 1;
  }

  private removeBody(p: Player): void {
    if (!p.alive) return;
    p.alive = false;
    p.using = false;
    this.dropBombIfCarried(p);
  }

  teamSize(team: Team, except?: Player): number {
    return this.list().filter((p) => p.team === team && p !== except).length;
  }

  /** Returns an error message, or null on success. */
  setTeam(p: Player, wanted: Team | 'auto'): string | null {
    if (this.options.mode === 'deathmatch') { p.team = 'none'; this.dirty = true; return null; }
    const a = this.teamSize('attackers', p), d = this.teamSize('defenders', p);
    let team: Team;
    if (wanted === 'auto' || wanted === 'none') {
      team = a !== d ? (a < d ? 'attackers' : 'defenders') : this.scoreA <= this.scoreD ? 'attackers' : 'defenders';
    } else {
      team = wanted;
      const mine = (team === 'attackers' ? a : d) + 1, theirs = team === 'attackers' ? d : a;
      if (mine > theirs + 1 && p.team !== team) return 'That team already has more players.';
    }
    if (team === p.team) return null;
    const wasAlive = p.alive;
    this.removeBody(p);
    p.team = team;
    this.dirty = true;
    if (p.deployed && wasAlive && (this.phase === Phase.Warmup || this.phase === Phase.Countdown || this.phase === Phase.Freeze)) this.spawn(p);
    return null;
  }

  setLoadout(p: Player, primary: Player['primary']): void {
    p.primary = primary;
    // Changing kit takes effect at once while nothing is at stake, otherwise on the next spawn.
    const early = this.phase === Phase.Warmup || this.phase === Phase.Countdown || this.phase === Phase.Freeze
      || this.tick < p.shieldUntil;
    if (p.alive && early) {
      const fresh = createSim(primary);
      p.sim.primary = primary;
      p.sim.mag = fresh.mag; p.sim.reserve = fresh.reserve;
      p.sim.slot = 0; p.sim.reload = 0; p.sim.draw = WEAPONS[primary].drawTime;
    }
  }

  deploy(p: Player): void {
    if (p.deployed) return;
    if (this.options.mode === 'bomb' && p.team === 'none') this.setTeam(p, 'auto');
    p.deployed = true;
    this.dirty = true;
    if (this.canSpawnNow()) this.spawn(p);
    else p.respawnAt = 0;
  }

  private canSpawnNow(): boolean {
    if (this.options.mode === 'deathmatch') return this.phase !== Phase.MatchEnd;
    return this.phase === Phase.Warmup || this.phase === Phase.Countdown || this.phase === Phase.Freeze;
  }

  /** Host-only change of settings. A new map or mode sends everyone back to the lobby. */
  configure(opts: RoomOptions): void {
    const restart = opts.map !== this.options.map || opts.mode !== this.options.mode;
    this.options = opts;
    if (restart) {
      this.map = loadMap(opts.map);
      for (const p of this.players.values()) {
        p.alive = false; p.deployed = false; p.using = false; p.team = 'none';
        p.resetStats();
      }
      this.resetMatch();
      for (const p of this.players.values()) this.setTeam(p, 'auto');
      this.broadcast({ k: 'notice', text: 'The host changed the match settings.' });
    }
    this.dirty = true;
  }

  /* ================================================================ */
  /* State for clients                                                 */
  /* ================================================================ */

  state(): RoomState {
    return {
      ...this.options,
      code: this.code,
      hostIdx: this.hostIdx,
      scoreAttackers: this.scoreA,
      scoreDefenders: this.scoreD,
      round: this.round,
      goal: this.phase >= Phase.Freeze && this.goal ? this.goal : this.options.roundsToWin,
      phase: this.phase,
      players: this.list().map((p) => ({
        idx: p.idx, name: p.name, team: p.team, kills: p.kills, deaths: p.deaths, assists: p.assists,
        damage: p.damage, headshots: p.headshots, ping: p.ping, connected: p.connected, deployed: p.deployed, alive: p.alive,
      })),
    };
  }

  summary(): RoomSummary {
    const { name, map, mode, maxPlayers } = this.options;
    return { code: this.code, name, map, mode, players: this.players.size, maxPlayers, phase: this.phase };
  }

  markDirty(): void { this.dirty = true; }

  private emit(p: Player, e: GameEvent): void { if (p.connected) p.outbox.push(e); }
  private broadcast(e: GameEvent, except?: Player): void {
    for (const p of this.players.values()) if (p !== except) this.emit(p, e);
  }

  private sendSnapshot(p: Player): void {
    const teammates = p.team !== 'none';
    const others: RemoteSnap[] = [];
    for (const o of this.players.values()) {
      if (o === p || !o.alive) continue;
      const s = o.sim;
      others.push({
        idx: o.idx, alive: true, grounded: s.grounded, ads: s.ads > 0.5, reloading: s.reload > 0, using: o.using,
        shielded: this.tick < o.shieldUntil,
        x: s.x, y: s.y, z: s.z, yaw: o.yaw, pitch: o.pitch, crouch: s.crouch,
        weapon: weaponIndex(heldWeapon(s)),
        hp: teammates && o.team === p.team ? o.hp : 255,
      });
    }
    const b = this.bomb;
    // Defenders never learn who carries the charge.
    const hideCarrier = b.state === BombState.Carried && p.team !== 'attackers';
    p.sink.sendVolatile('s', encodeSnapshot({
      tick: this.tick, ack: p.lastSeq, phase: this.phase,
      timeLeft: this.phaseEnd ? Math.max(0, Math.min(65534, this.phaseEnd - this.tick)) : 65535,
      self: {
        alive: p.alive, shielded: this.tick < p.shieldUntil, spawnId: p.spawnId, spawnYaw: p.spawnYaw,
        hp: p.hp, armor: p.armor,
        respawn: !p.alive && p.respawnAt > this.tick ? p.respawnAt - this.tick : 0,
        sim: p.sim,
      },
      bomb: hideCarrier ? { ...b, carrier: NOBODY, x: 0, y: 0, z: 0 } : b,
      others,
    }));
  }

  /* ================================================================ */
  /* Simulation                                                        */
  /* ================================================================ */

  step(): void {
    this.tick++;
    for (const p of this.players.values()) this.stepConnection(p);
    for (const p of this.players.values()) this.stepInputs(p);
    this.separatePlayers();
    for (const p of this.players.values()) if (p.alive) p.record(this.tick);
    this.stepBomb();
    if (this.options.mode === 'bomb') this.stepBombMode(); else this.stepDeathmatch();
    this.flush();
  }

  private stepConnection(p: Player): void {
    if (p.connected) return;
    const gone = this.tick - p.disconnectedAt;
    if (p.alive && gone > secs(RECONNECT.bodySeconds)) { this.removeBody(p); this.dirty = true; }
    if (gone > secs(RECONNECT.slotSeconds)) this.leave(p);
  }

  private stepInputs(p: Player): void {
    // One command per tick on average: sending faster buys nothing.
    p.credit = Math.min(p.credit + 1.02, 15);
    if (!p.alive) {
      if (p.queue.length) { p.lastSeq = p.queue[p.queue.length - 1]!.seq; p.queue = []; }
      return;
    }
    if (p.queue.length === 0) {
      p.starved++;
      p.buffering = true;
      // No input for a while (tab hidden, connection lost): keep gravity and timers running.
      if (p.starved > 15) {
        this.runCmd(p, { seq: p.lastSeq, buttons: 0, yaw: p.yaw, pitch: p.pitch, viewTick: this.tick });
        p.credit = Math.max(0, p.credit - 1);
      }
      return;
    }
    // After a gap, wait for a second command so uneven arrival does not become uneven motion.
    if (p.buffering && p.queue.length < 2 && p.starved < 4) { p.starved++; return; }
    p.buffering = false;
    p.starved = 0;
    // Commands beyond the reserve stand for time that has already been simulated.
    const extra = p.queue.length - Math.floor(p.credit) - 6;
    if (extra > 0) p.queue.splice(0, extra);
    let n = p.queue.length > 12 ? 3 : p.queue.length > 5 ? 2 : 1;
    while (n-- > 0 && p.credit >= 1 && p.queue.length > 0 && p.alive) {
      const c = p.queue.shift()!;
      p.credit -= 1;
      p.lastSeq = c.seq;
      this.runCmd(p, c);
    }
  }

  private runCmd(p: Player, c: Cmd): void {
    p.yaw = c.yaw; p.pitch = c.pitch;
    const action = c.buttons & Btn.Use ? bombAction(this.map, p.team, p.idx, p.sim, this.bomb, this.phase) : null;
    p.using = action !== null && (this.bomb.actor === NOBODY || this.bomb.actor === p.idx || this.actionTicks === 0);
    if (c.buttons & Btn.Drop) this.throwBomb(p);
    const ev = stepPlayer(this.map.move, p.sim, c, { ...phaseAllows(this.phase), busy: p.using }, p.idx);
    if (ev.reloadStarted) this.broadcast({ k: 'reload', p: p.idx }, p);
    if (ev.landed > 13) this.applyDamage(p, null, Math.round((ev.landed - 13) * 9), 0, 'legs', 'fall', 0, 0);
    if (ev.shot && p.alive) this.fire(p, ev.shot, c.viewTick);
  }

  /** Nudge overlapping players apart. Small enough for clients to absorb as smoothing. */
  private separatePlayers(): void {
    const alive = this.list().filter((p) => p.alive);
    for (let i = 0; i < alive.length; i++) {
      for (let j = i + 1; j < alive.length; j++) {
        const a = alive[i]!.sim, b = alive[j]!.sim;
        if (Math.abs(a.y - b.y) > 1.5) continue;
        let dx = b.x - a.x, dz = b.z - a.z;
        const d = Math.hypot(dx, dz), min = PLAYER.radius * 2;
        if (d >= min) continue;
        if (d < 1e-3) { dx = 1; dz = 0; } else { dx /= d; dz /= d; }
        const push = Math.min(0.03, (min - d) / 2);
        for (const [s, k] of [[a, -push], [b, push]] as const) {
          moveAxis(this.map.move, s, bodyHeight(s.crouch), 'x', dx * k);
          moveAxis(this.map.move, s, bodyHeight(s.crouch), 'z', dz * k);
        }
      }
    }
  }

  /* ================================================================ */
  /* Combat                                                            */
  /* ================================================================ */

  private hostile(a: Player, b: Player): boolean {
    return a !== b && b.alive && (this.options.mode === 'deathmatch' || a.team !== b.team);
  }

  private fire(p: Player, shot: Shot, viewTick: number): void {
    p.shieldUntil = 0;
    this.broadcast({
      k: 'shot', p: p.idx, w: shot.weapon, h: shot.heavy,
      o: [+shot.eye.x.toFixed(2), +shot.eye.y.toFixed(2), +shot.eye.z.toFixed(2)],
      y: +shot.yaw.toFixed(4), x: +shot.pitch.toFixed(4), s: shot.seed, sp: +shot.spread.toFixed(4),
    }, p);

    // Lag compensation: test against where the shooter saw everyone, within limits.
    const at = Math.max(this.tick - MAX_REWIND_TICKS, Math.min(this.tick - 1, viewTick));
    const targets = this.list().filter((q) => this.hostile(p, q)).map((q) => ({ q, pose: q.poseAt(at) }));
    const def = WEAPONS[shot.weapon];
    if (shot.weapon === 'knife') return this.stab(p, shot, targets);

    const hits = new Map<Player, { health: number; armor: number; zone: HitZone; at: Vec3; dir: Vec3 }>();
    for (const d of pelletDirs(shot.yaw, shot.pitch, shot.spread, shot.seed, def.pellets)) {
      let reach = this.map.rays.raycast(shot.eye, d, def.range)?.t ?? def.range;
      let best: { q: Player; zone: HitZone } | null = null;
      for (const { q, pose } of targets) {
        const h = rayPlayer(shot.eye, d, reach, pose);
        if (h) { reach = h.t; best = { q, zone: h.zone }; }
      }
      if (!best) continue;
      const armor = best.q.armor - (hits.get(best.q)?.armor ?? 0);
      const dmg = computeDamage(def, def.damage, best.zone, reach, armor);
      const prev = hits.get(best.q);
      const point = { x: shot.eye.x + d.x * reach, y: shot.eye.y + d.y * reach, z: shot.eye.z + d.z * reach };
      if (prev) {
        prev.health += dmg.health; prev.armor += dmg.armor;
        if (best.zone === 'head') prev.zone = 'head';
      } else hits.set(best.q, { ...dmg, zone: best.zone, at: point, dir: d });
    }
    for (const [q, h] of hits) {
      this.broadcast({ k: 'blood', at: [+h.at.x.toFixed(2), +h.at.y.toFixed(2), +h.at.z.toFixed(2)], zone: h.zone, victim: q.idx });
      this.applyDamage(q, p, h.health, h.armor, h.zone, shot.weapon, h.dir.x, h.dir.z);
    }
  }

  private stab(p: Player, shot: Shot, targets: { q: Player; pose: ReturnType<Player['poseAt']> }[]): void {
    const def = WEAPONS.knife;
    let reach = def.range as number;
    let hit: { q: Player; yaw: number; d: Vec3 } | null = null;
    // A small fan makes the blade forgiving without extending its reach.
    for (const [dy, dp] of [[0, 0], [0.14, 0], [-0.14, 0], [0, 0.14], [0, -0.2]] as const) {
      const d = viewDir(shot.yaw + dy, Math.max(-1.55, Math.min(1.55, shot.pitch + dp)));
      const wall = this.map.rays.raycast(shot.eye, d, def.range)?.t ?? def.range;
      for (const { q, pose } of targets) {
        const h = rayPlayer(shot.eye, d, Math.min(reach, wall), pose);
        if (h) { reach = h.t; hit = { q, yaw: pose.yaw, d }; }
      }
    }
    if (!hit) return;
    const facing = viewDir(hit.yaw, 0);
    const behind = facing.x * hit.d.x + facing.z * hit.d.z > 0.5;
    const base = (shot.heavy ? KNIFE_HEAVY.damage : def.damage) * (behind ? KNIFE_HEAVY.backstabMult : 1);
    const dmg = computeDamage(def, base, 'body', 0, hit.q.armor);
    const e = shot.eye, d = hit.d;
    this.broadcast({ k: 'blood', at: [+(e.x + d.x * reach).toFixed(2), +(e.y + d.y * reach).toFixed(2), +(e.z + d.z * reach).toFixed(2)], zone: 'body', victim: hit.q.idx });
    this.applyDamage(hit.q, p, dmg.health, dmg.armor, 'body', 'knife', d.x, d.z);
  }

  private applyDamage(victim: Player, attacker: Player | null, health: number, armor: number, zone: HitZone,
    cause: WeaponId | 'bomb' | 'fall', dx: number, dz: number): void {
    if (!victim.alive || this.tick < victim.shieldUntil || this.phase === Phase.MatchEnd) return;
    const dealt = Math.min(victim.hp, health);
    victim.hp -= dealt;
    victim.armor = Math.max(0, victim.armor - armor);
    const kill = victim.hp <= 0;
    if (attacker) {
      attacker.damage += dealt;
      victim.damageFrom.set(attacker.idx, (victim.damageFrom.get(attacker.idx) ?? 0) + dealt);
      this.emit(attacker, { k: 'hit', victim: victim.idx, dmg: dealt, zone, kill, armor: armor > 0 });
    }
    this.emit(victim, { k: 'hurt', from: attacker?.idx ?? NOBODY, dmg: dealt, dx: +dx.toFixed(2), dz: +dz.toFixed(2) });
    if (kill) this.kill(victim, attacker, cause, zone === 'head', dx, dz);
  }

  private kill(victim: Player, attacker: Player | null, cause: WeaponId | 'bomb' | 'fall', head: boolean, dx: number, dz: number): void {
    victim.alive = false;
    victim.using = false;
    victim.deaths++;
    let assist = NOBODY, most = 34;
    for (const [idx, dmg] of victim.damageFrom) {
      if (idx !== attacker?.idx && dmg > most && this.players.has(idx)) { assist = idx; most = dmg; }
    }
    if (assist !== NOBODY) this.players.get(assist)!.assists++;
    if (attacker) { attacker.kills++; if (head) attacker.headshots++; }
    this.broadcast({ k: 'kill', killer: attacker?.idx ?? NOBODY, victim: victim.idx, assist, w: cause, head, dx: +dx.toFixed(2), dz: +dz.toFixed(2) });
    this.dropBombIfCarried(victim);
    if (this.options.mode === 'deathmatch' || this.phase === Phase.Warmup || this.phase === Phase.Countdown) {
      victim.respawnAt = this.tick + secs(DM.respawnSeconds);
    } else victim.respawnAt = 0;
    this.dirty = true;
  }

  /* ================================================================ */
  /* Spawning                                                          */
  /* ================================================================ */

  private spawn(p: Player): void {
    const s = this.pickSpawn(p);
    p.sim = createSim(p.primary);
    p.sim.x = s.x; p.sim.y = s.y; p.sim.z = s.z;
    p.sim.draw = WEAPONS[p.primary].drawTime;
    p.yaw = p.spawnYaw = s.yaw;
    p.pitch = 0;
    p.hp = HEALTH_MAX; p.armor = ARMOR_MAX;
    p.alive = true; p.using = false;
    p.spawnId = (p.spawnId + 1) & 255;
    p.respawnAt = 0;
    p.shieldUntil = this.options.mode === 'deathmatch' ? this.tick + secs(DM.protectionSeconds) : 0;
    p.damageFrom.clear();
    p.clearHistory(this.tick);
    p.record(this.tick);
    this.broadcast({ k: 'spawn', p: p.idx });
    this.dirty = true;
  }

  private pickSpawn(p: Player): Spawn {
    const { attackers, defenders, deathmatch } = this.map.def.spawns;
    const living = this.list().filter((q) => q !== p && q.alive);
    if (this.options.mode === 'bomb') {
      const pool = p.team === 'attackers' ? attackers : defenders;
      const open = pool.filter((s) => living.every((q) => Math.hypot(q.sim.x - s.x, q.sim.z - s.z) > 0.9));
      const from = open.length ? open : pool;
      return from[Math.floor(Math.random() * Math.min(5, from.length))]!;
    }
    // Deathmatch: far from everyone, and preferably out of sight.
    const scored = deathmatch.map((s) => {
      let score = Math.random() * 4;
      let nearest = 40;
      for (const q of living) {
        nearest = Math.min(nearest, Math.hypot(q.sim.x - s.x, q.sim.z - s.z));
        const eye = { x: q.sim.x, y: q.sim.y + eyeHeight(q.sim.crouch), z: q.sim.z };
        if (this.map.rays.clear(eye, { x: s.x, y: s.y + 1.4, z: s.z })) score -= 18;
      }
      return { s, score: score + nearest };
    }).sort((a, b) => b.score - a.score);
    return scored[Math.floor(Math.random() * 3)]!.s;
  }

  private respawnWaiting(): void {
    for (const p of this.players.values()) {
      if (p.deployed && !p.alive && p.connected && this.tick >= p.respawnAt) this.spawn(p);
    }
  }

  /* ================================================================ */
  /* Bomb                                                              */
  /* ================================================================ */

  private dropBombIfCarried(p: Player): void {
    if (this.bomb.state !== BombState.Carried || this.bomb.carrier !== p.idx) return;
    this.placeDropped(p);
  }

  /** The charge travels as a crouched body would, so it always rests where somebody can reach it. */
  private placeDropped(p: Player, dx = 0, dz = 0): void {
    const at = { x: p.sim.x, y: p.sim.y, z: p.sim.z }, w = this.map.move, h = bodyHeight(1);
    if (dx !== 0 || dz !== 0) {
      moveAxis(w, at, h, 'y', PLAYER.stepHeight);
      moveAxis(w, at, h, 'x', dx);
      moveAxis(w, at, h, 'z', dz);
    }
    moveAxis(w, at, h, 'y', -20);
    // Lie on the floor under the middle, unless that is far below the edge it hangs over.
    const down = this.map.rays.raycast({ x: at.x, y: at.y + 0.5, z: at.z }, { x: 0, y: -1, z: 0 }, 1.7);
    Object.assign(this.bomb, { state: BombState.Dropped, carrier: NOBODY, x: at.x, y: down ? at.y + 0.5 - down.t : at.y, z: at.z, progress: 0, actor: NOBODY });
    this.actionTicks = 0;
    this.broadcast({ k: 'bombDropped' });
  }

  private throwBomb(p: Player): void {
    if (this.bomb.state !== BombState.Carried || this.bomb.carrier !== p.idx || p.using) return;
    const d = viewDir(p.yaw, 0);
    this.bomb.blockedPicker = p.idx;
    this.bomb.blockedUntil = this.tick + secs(1.5);
    this.placeDropped(p, d.x * 1.85, d.z * 1.85);
  }

  private stepBomb(): void {
    const b = this.bomb;
    if (b.state === BombState.Carried) {
      const c = this.players.get(b.carrier);
      if (c?.alive) { b.x = c.sim.x; b.y = c.sim.y; b.z = c.sim.z; }
    }
    if (b.state === BombState.Dropped && this.phase === Phase.Live) {
      for (const p of this.players.values()) {
        if (!p.alive || p.team !== 'attackers') continue;
        if (p.idx === b.blockedPicker && this.tick < b.blockedUntil) continue;
        if (Math.hypot(p.sim.x - b.x, p.sim.z - b.z) < ROUND.pickupRange && Math.abs(p.sim.y - b.y) < 1.5) {
          b.state = BombState.Carried; b.carrier = p.idx;
          this.broadcast({ k: 'bombPicked', p: p.idx });
          break;
        }
      }
    }

    // Plant and defuse progress belongs to one player at a time and resets when they let go.
    // A late packet must not finish a plant after the round has been decided.
    const open = this.phase === Phase.Live || this.phase === Phase.Planted;
    const busy = !open ? undefined : this.list().find((p) => p.alive && p.using && (b.actor === NOBODY || b.actor === p.idx))
      ?? this.list().find((p) => p.alive && p.using);
    if (!busy) { b.actor = NOBODY; b.progress = 0; this.actionTicks = 0; return; }
    if (b.actor !== busy.idx) { b.actor = busy.idx; this.actionTicks = 0; }
    this.actionTicks++;
    const planting = busy.team === 'attackers';
    const need = secs(planting ? this.rules.plantSeconds : this.rules.defuseSeconds);
    b.progress = Math.min(1, this.actionTicks / need);
    if (this.actionTicks < need) return;
    busy.using = false;
    b.actor = NOBODY; b.progress = 0; this.actionTicks = 0;
    if (planting) this.plant(busy); else this.defuse(busy);
  }

  private plant(p: Player): void {
    const b = this.bomb;
    Object.assign(b, { state: BombState.Planted, carrier: NOBODY, x: p.sim.x, y: p.sim.y, z: p.sim.z, planter: p.idx, timer: secs(this.rules.bombSeconds) });
    const { A } = this.map.def.sites;
    const site = p.sim.x > A.x0 && p.sim.x < A.x1 && p.sim.z > A.z0 && p.sim.z < A.z1 ? 'A' : 'B';
    this.setPhase(Phase.Planted, this.rules.bombSeconds);
    this.broadcast({ k: 'bombPlanted', p: p.idx, site });
  }

  private defuse(p: Player): void {
    this.bomb.state = BombState.Defused;
    this.broadcast({ k: 'bombDefused', p: p.idx });
    this.endRound('defenders', 'defused');
  }

  private explode(): void {
    const b = this.bomb;
    b.state = BombState.Exploded;
    this.broadcast({ k: 'bombExploded', at: [+b.x.toFixed(2), +b.y.toFixed(2), +b.z.toFixed(2)] });
    for (const p of this.list()) {
      if (!p.alive) continue;
      const d = Math.hypot(p.sim.x - b.x, p.sim.y - b.y, p.sim.z - b.z);
      const dmg = Math.round(ROUND.bombDamage * (1 - d / ROUND.bombRadius));
      if (dmg > 0) {
        const n = Math.hypot(p.sim.x - b.x, p.sim.z - b.z) || 1;
        this.applyDamage(p, null, dmg, 0, 'body', 'bomb', (p.sim.x - b.x) / n, (p.sim.z - b.z) / n);
      }
    }
    this.endRound('attackers', 'exploded');
  }

  private clearBomb(): void {
    Object.assign(this.bomb, { state: BombState.None, carrier: NOBODY, x: 0, y: 0, z: 0, timer: 0, progress: 0, actor: NOBODY, planter: NOBODY, blockedPicker: NOBODY });
    this.actionTicks = 0;
  }

  /* ================================================================ */
  /* Match flow                                                        */
  /* ================================================================ */

  private setPhase(phase: Phase, seconds: number): void {
    this.phase = phase;
    this.phaseEnd = seconds > 0 ? this.tick + secs(seconds) : 0;
    this.dirty = this.urgent = true;
  }

  private get phaseOver(): boolean { return this.phaseEnd > 0 && this.tick >= this.phaseEnd; }

  private resetMatch(): void {
    this.scoreA = this.scoreD = this.round = 0;
    this.clearBomb();
    this.setPhase(Phase.Warmup, 0);
  }

  private deployed(team?: Team): Player[] {
    return this.list().filter((p) => p.deployed && (team === undefined || p.team === team));
  }

  private stepBombMode(): void {
    const ready = this.deployed('attackers').length > 0 && this.deployed('defenders').length > 0;
    const playing = this.phase >= Phase.Freeze && this.phase <= Phase.RoundEnd;
    // Leaving after the deciding round does not undo the match.
    const decided = this.phase === Phase.RoundEnd && Math.max(this.scoreA, this.scoreD) >= this.goal;
    if (playing && !ready && !decided) {
      this.broadcast({ k: 'notice', text: 'Not enough players. Back to warm-up.' });
      this.resetMatch();
      this.respawnWaiting();
      return;
    }
    switch (this.phase) {
      case Phase.Warmup:
        this.respawnWaiting();
        if (ready) this.setPhase(Phase.Countdown, this.rules.warmupCountdownSeconds);
        break;
      case Phase.Countdown:
        this.respawnWaiting();
        if (!ready) this.setPhase(Phase.Warmup, 0);
        else if (this.phaseOver) this.startMatch();
        break;
      case Phase.Freeze:
        this.respawnWaiting();
        // A whole side offline means a dropped connection, not a forfeit: hold the round for them.
        if (!this.anyOnline('attackers') || !this.anyOnline('defenders')) {
          this.phaseEnd = Math.max(this.phaseEnd, this.tick + secs(this.rules.freezeSeconds));
        }
        if (this.phaseOver) {
          this.giveBomb();
          this.setPhase(Phase.Live, this.rules.liveSeconds);
          this.broadcast({ k: 'roundLive' });
        }
        break;
      case Phase.Live:
        if (!this.anyAlive('attackers')) this.endRound('defenders', 'elimination');
        else if (!this.anyAlive('defenders')) this.endRound('attackers', 'elimination');
        else if (this.phaseOver) this.endRound('defenders', 'time');
        break;
      case Phase.Planted:
        this.bomb.timer = Math.max(0, this.phaseEnd - this.tick);
        if (this.phaseOver) this.explode();
        else if (!this.anyAlive('defenders')) this.endRound('attackers', 'elimination');
        break;
      case Phase.RoundEnd:
        if (this.bomb.state === BombState.Planted) this.bomb.timer = Math.max(0, this.bomb.timer - 1);
        if (this.phaseOver) this.nextRound();
        break;
      case Phase.MatchEnd:
        if (this.phaseOver) { this.resetMatch(); this.newWarmup(); }
        break;
    }
  }

  private anyAlive(team: Team): boolean {
    for (const p of this.players.values()) if (p.alive && p.team === team) return true;
    return false;
  }

  private anyOnline(team: Team): boolean { return this.deployed(team).some((p) => p.connected); }

  /** Hand the charge to a random attacker unless someone already has it. */
  private giveBomb(): void {
    const carriers = this.deployed('attackers').filter((p) => p.alive);
    if (this.bomb.state !== BombState.None || !carriers.length) return;
    this.bomb.state = BombState.Carried;
    this.bomb.carrier = carriers[Math.floor(Math.random() * carriers.length)]!.idx;
  }

  private startMatch(): void {
    this.scoreA = this.scoreD = this.round = 0;
    this.goal = this.options.roundsToWin;
    for (const p of this.players.values()) p.resetStats();
    this.broadcast({ k: 'matchStart' });
    this.beginRound(false);
  }

  private beginRound(swapped: boolean): void {
    this.round++;
    this.clearBomb();
    this.setPhase(Phase.Freeze, this.rules.freezeSeconds);
    for (const p of this.players.values()) p.alive = false;
    for (const p of this.deployed()) if (p.connected) this.spawn(p);
    this.giveBomb();
    this.broadcast({ k: 'roundStart', round: this.round, swapped });
  }

  private endRound(winner: Team, reason: RoundReason): void {
    if (this.phase === Phase.RoundEnd || this.phase === Phase.MatchEnd) return;
    if (winner === 'attackers') this.scoreA++; else this.scoreD++;
    this.setPhase(Phase.RoundEnd, this.rules.endSeconds);
    this.broadcast({ k: 'roundEnd', winner, reason });
  }

  private nextRound(): void {
    const { goal } = this;
    if (this.scoreA >= goal || this.scoreD >= goal) {
      const winner: Team = this.scoreA > this.scoreD ? 'attackers' : 'defenders';
      return this.finishMatch(winner, NOBODY);
    }
    // Sides swap once, after the most rounds that can be played without a winner on either half.
    const swap = this.round === goal - 1;
    if (swap) {
      for (const p of this.players.values()) {
        if (p.team !== 'none') p.team = p.team === 'attackers' ? 'defenders' : 'attackers';
      }
      [this.scoreA, this.scoreD] = [this.scoreD, this.scoreA];
    }
    this.beginRound(swap);
  }

  private finishMatch(winner: Team, winnerIdx: number): void {
    this.setPhase(Phase.MatchEnd, this.rules.matchEndSeconds);
    this.broadcast({ k: 'matchEnd', winner, winnerIdx });
    this.onMatchEnd({
      mode: this.options.mode, map: this.options.map,
      players: this.deployed().map((p) => ({
        guestId: p.guestId, name: p.name, kills: p.kills, deaths: p.deaths,
        won: this.options.mode === 'bomb' ? p.team === winner : p.idx === winnerIdx,
      })),
    });
  }

  /** Everyone still here starts the next warm-up fresh. */
  private newWarmup(): void {
    for (const p of this.players.values()) { p.alive = false; p.respawnAt = 0; p.resetStats(); }
    this.respawnWaiting();
  }

  private stepDeathmatch(): void {
    switch (this.phase) {
      case Phase.Warmup:
      case Phase.Countdown:
        this.respawnWaiting();
        if (this.deployed().length >= 2) {
          for (const p of this.players.values()) { p.resetStats(); p.alive = false; p.respawnAt = 0; }
          this.setPhase(Phase.Live, this.rules.dmSeconds ?? this.options.dmMinutes * 60);
          this.respawnWaiting();
          this.broadcast({ k: 'matchStart' });
        }
        break;
      case Phase.Live:
        this.respawnWaiting();
        if (this.phaseOver) {
          const top = this.deployed().sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)[0];
          this.finishMatch('none', top?.idx ?? NOBODY);
        }
        break;
      case Phase.MatchEnd:
        if (this.phaseOver) { this.resetMatch(); this.newWarmup(); }
        break;
      default:
        this.setPhase(Phase.Warmup, 0);
    }
  }

  /* ================================================================ */
  /* Output                                                            */
  /* ================================================================ */

  private flush(): void {
    const state = this.dirty && (this.urgent || this.tick % 6 === 0) ? this.state() : null;
    if (state) this.dirty = this.urgent = false;
    const snap = this.tick % SNAPSHOT_EVERY === 0;
    for (const p of this.players.values()) {
      if (!p.connected) continue;
      if (state) p.sink.send('room:state', state);
      if (p.outbox.length) {
        if (p.deployed) p.sink.send('ev', p.outbox.slice());
        p.outbox.length = 0;
      }
      if (snap && p.deployed) this.sendSnapshot(p);
    }
  }
}
