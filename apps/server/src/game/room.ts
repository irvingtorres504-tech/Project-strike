import {
  ARMOR_MAX, bodyHeight, BombState, Btn, clamp, computeDamage, createSim, DM, encodeSnapshot, eyeOf, giveWeapon, HEALTH_MAX,
  heldWeapon, HOTSPOT, isRoundMode, isTeamMode, KNIFE_HEAVY, loadMap, loseWeapon, MAX_PLAYERS, MAX_REWIND_TICKS, moveAxis, pelletDirs, Phase, phaseAllows,
  PLAYER, rayPlayer, RECONNECT, SNAPSHOT_EVERY, stepPlayer, STREAK_KILLS, viewDir, weaponIndex, WEAPONS,
  type BombSnap, type Cause, type Cmd, type GameEvent, type GameMode, type HitZone, type LoadedMap, type Loadout, type RemoteSnap, type RoomOptions,
  type RoomState, type RoomSummary, type RosterEntry, type Shot, type Team, type Vec3, type WeaponDef,
} from '@strike/shared';
import { BombMode } from './bomb.ts';
import { DeathmatchMode } from './deathmatch.ts';
import { HotspotMode } from './hotspot.ts';
import { ImpostorMode } from './impostor.ts';
import { Items } from './items.ts';
import type { Mode } from './mode.ts';
import { Player, type Sink } from './player.ts';
import { Powers } from './powers.ts';
import { DEFAULT_RULES, NOBODY, r2, secs, type Rules } from './rules.ts';

export interface MatchPlayerResult { guestId: string; name: string; kills: number; deaths: number; won: boolean }
export interface MatchResult { mode: string; map: string; players: MatchPlayerResult[] }

/** Who set off something that does harm later. They may change sides, die or leave before it does. */
export interface Source { owner: Player; team: Team }
/** One blow: all of it, which is what an Aegis shield takes, and how it splits between health and armor without one. */
export interface Damage { raw: number; health: number; armor: number }

const MODES: Record<GameMode, new (room: Room) => Mode> = { bomb: BombMode, deathmatch: DeathmatchMode, hotspot: HotspotMode, impostor: ImpostorMode };
const NO_BOMB: BombSnap = { state: BombState.None, carrier: NOBODY, x: 0, y: 0, z: 0, timer: 0, progress: 0, actor: NOBODY };
/** Enemies under Phantom are not even sent to clients further away than this. */
const CLOAK_RANGE = 12;
/** Keys that act once per press inside the simulation. */
const ONCE = Btn.Nade | Btn.NadeNext | Btn.Ability | Btn.Power;

const blow = (def: WeaponDef, base: number, zone: HitZone, distance: number, armor: number): Damage =>
  ({ raw: computeDamage(def, base, zone, distance, 0).health, ...computeDamage(def, base, zone, distance, armor) });

/** One isolated match: its own players, world state, clock and combat. The rules of play are up to its mode. */
export class Room {
  readonly players = new Map<number, Player>();
  map: LoadedMap;
  hostIdx = 0;
  tick = 0;
  phase: Phase = Phase.Warmup;
  /** Tick at which the phase ends, or 0 when it has no limit. */
  phaseEnd = 0;
  scoreA = 0;
  scoreD = 0;
  round = 0;
  /** Rounds or points that win the match being played, fixed when it starts. */
  goal = 0;
  /** Tick at which the last connected player went away, or 0. */
  emptySince = 0;
  onMatchEnd: (r: MatchResult) => void = () => {};

  readonly rules: Rules;
  mode: Mode;
  readonly items = new Items(this);
  readonly powers = new Powers(this);
  private dirty = true;
  /** Send the roster ahead of this tick's events, so clients read them with current teams. */
  private urgent = false;
  private ids = 0;

  constructor(readonly code: string, public options: RoomOptions, rules: Partial<Rules> = {}) {
    this.rules = { ...DEFAULT_RULES, ...rules };
    this.map = loadMap(options.map);
    this.mode = new MODES[options.mode](this);
  }

  /** Numbers for things in the world: never reused within a room. */
  nextId(): number { return ++this.ids; }

  /* ================================================================ */
  /* Membership                                                        */
  /* ================================================================ */

  get connectedCount(): number { return this.list().filter((p) => p.connected).length; }
  get full(): boolean { return this.players.size >= this.options.maxPlayers; }

  list(): Player[] { return [...this.players.values()]; }
  deployed(team?: Team): Player[] {
    return this.list().filter((p) => p.deployed && (team === undefined || p.team === team));
  }

  join(guestId: string, name: string, sink: Sink): Player | null {
    if (this.full) return null;
    const p = new Player(this.freeSeat(), guestId, this.uniqueName(name), sink);
    p.resetNet(sink);
    this.players.set(p.idx, p);
    if (this.connectedCount === 1) this.hostIdx = p.idx;
    this.emptySince = 0;
    // Everyone starts on the smaller side; the lobby lets them switch.
    this.setTeam(p, 'auto');
    this.dirty = true;
    return p;
  }

  /** The lowest free number. Bodies are known by theirs, so one that still lies on the map is the last to be given away. */
  private freeSeat(): number {
    const free = Array.from({ length: MAX_PLAYERS }, (_, i) => i).filter((i) => !this.players.has(i));
    const idx = free.find((i) => !this.items.bodies.some((b) => b.victim === i)) ?? free[0]!;
    this.items.removeBodyOf(idx);
    return idx;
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
    this.mode.tellRole?.(p);
    this.emptySince = 0;
    if (!this.players.get(this.hostIdx)?.connected) this.hostIdx = p.idx;
    this.dirty = true;
  }

  leave(p: Player): void {
    // The seat may have expired and gone to someone else since.
    if (this.players.get(p.idx) !== p) return;
    this.takeAway(p);
    this.players.delete(p.idx);
    // Whoever sits here next has not earned any assists.
    for (const q of this.players.values()) q.damageFrom.delete(p.idx);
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

  /** Remove the character of somebody who is gone, leaving their gun behind. */
  private takeAway(p: Player): void {
    if (p.alive) this.items.dropFrom(p);
    this.removeBody(p);
  }

  private removeBody(p: Player): void {
    if (!p.alive) return;
    p.down();
    this.mode.onDown?.(p);
  }

  teamSize(team: Team, except?: Player): number {
    return this.list().filter((p) => p.team === team && p !== except).length;
  }

  /** Before the first shot counts: kit and sides can still change freely. */
  private get early(): boolean { return this.phase === Phase.Warmup || this.phase === Phase.Countdown || this.phase === Phase.Freeze; }

  /** Returns an error message, or null on success. */
  setTeam(p: Player, wanted: Team | 'auto'): string | null {
    if (!isTeamMode(this.options.mode)) { p.team = 'none'; this.dirty = true; return null; }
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
    if (p.deployed && wasAlive) {
      if (this.early) this.spawn(p); else p.respawnAt = this.nextRespawn();
    }
    return null;
  }

  setLoadout(p: Player, loadout: Loadout): void {
    p.loadout = loadout;
    // Changing kit takes effect at once while nothing is at stake, otherwise on the next spawn.
    if (!p.alive || !(this.early || this.tick < p.shieldUntil)) return;
    const s = p.sim, { primary, secondary, ability } = loadout;
    if (s.ability !== ability) { s.ability = ability; s.charges = 0; }
    for (const [slot, w] of [[1, secondary], [0, primary]] as const) {
      if (w === (slot ? s.secondary : s.primary)) continue;
      loseWeapon(s, slot);
      giveWeapon(s, w, WEAPONS[w].mag, WEAPONS[w].reserve, true);
    }
  }

  deploy(p: Player): void {
    if (p.deployed) return;
    if (isTeamMode(this.options.mode) && p.team === 'none') this.setTeam(p, 'auto');
    p.deployed = p.needsWorld = true;
    this.dirty = true;
    if (isRoundMode(this.options.mode) ? this.early : this.phase !== Phase.MatchEnd) this.spawn(p);
    else p.respawnAt = 0;
  }

  /** Host-only change of settings. A new map or mode sends everyone back to the lobby. */
  configure(opts: RoomOptions): void {
    const restart = opts.map !== this.options.map || opts.mode !== this.options.mode;
    this.options = opts;
    if (restart) {
      for (const p of this.players.values()) {
        p.down();
        p.deployed = false; p.team = 'none';
        p.resetStats();
      }
      this.mode.reset();
      this.map = loadMap(opts.map);
      this.mode = new MODES[opts.mode](this);
      this.powers.clear();
      this.resetMatch();
      for (const p of this.players.values()) this.setTeam(p, 'auto');
      this.broadcast({ k: 'notice', text: 'The host changed the match settings.' });
    }
    this.dirty = true;
  }

  /* ================================================================ */
  /* State for clients                                                 */
  /* ================================================================ */

  /** The room as `viewer` may know it. In Impostor mode no two players know the same. */
  state(viewer: Player): RoomState {
    return {
      ...this.options,
      code: this.code,
      hostIdx: this.hostIdx,
      scoreAttackers: this.scoreA,
      scoreDefenders: this.scoreD,
      round: this.round,
      goal: this.phase >= Phase.Freeze && this.goal ? this.goal : this.mode.target,
      needs: this.options.mode === 'impostor' ? this.rules.impostorMinPlayers : 2,
      phase: this.phase,
      players: this.list().map((p) => {
        const e: RosterEntry = {
          idx: p.idx, name: p.name, team: p.team, kills: p.kills, deaths: p.deaths, assists: p.assists, damage: p.damage, headshots: p.headshots,
          ping: p.ping, connected: p.connected, deployed: p.deployed, alive: p.alive, role: null, score: p.score,
        };
        this.mode.mask?.(e, p, viewer);
        return e;
      }),
    };
  }

  summary(): RoomSummary {
    const { name, map, mode, maxPlayers } = this.options;
    return { code: this.code, name, map, mode, players: this.players.size, maxPlayers, phase: this.phase };
  }

  markDirty(urgent = false): void { this.dirty = true; this.urgent ||= urgent; }

  emit(p: Player, e: GameEvent): void { if (p.connected) p.outbox.push(e); }
  broadcast(e: GameEvent, except?: Player): void {
    for (const p of this.players.values()) if (p !== except) this.emit(p, e);
  }

  private sendSnapshot(p: Player): void {
    const others: RemoteSnap[] = [];
    for (const o of this.players.values()) {
      if (o === p || !o.alive) continue;
      const s = o.sim, mate = this.sameSide(p, o), cloaked = this.tick < o.cloakUntil;
      if (cloaked && !mate && Math.hypot(s.x - p.sim.x, s.y - p.sim.y, s.z - p.sim.z) > CLOAK_RANGE) continue;
      others.push({
        idx: o.idx, alive: true, grounded: s.grounded, ads: s.ads > 0.5, reloading: s.reload > 0, using: o.using,
        shielded: this.tick < o.shieldUntil || o.overshield > 0, sprinting: s.sprint > 0.5, cloaked,
        x: s.x, y: s.y, z: s.z, yaw: o.yaw, pitch: o.pitch, crouch: s.crouch,
        weapon: weaponIndex(heldWeapon(s)),
        hp: mate ? o.hp : 255,
      });
    }
    const b = this.mode.bomb ?? NO_BOMB, z = this.mode.zone;
    // Defenders never learn who carries the charge.
    const hideCarrier = b.state === BombState.Carried && p.team !== 'attackers';
    p.sink.sendVolatile('s', encodeSnapshot({
      tick: this.tick, ack: p.lastSeq, phase: this.phase,
      timeLeft: this.phaseEnd ? clamp(this.phaseEnd - this.tick, 0, 65534) : 65535,
      self: {
        alive: p.alive, shielded: this.tick < p.shieldUntil, spawnId: p.spawnId, spawnYaw: p.spawnYaw,
        hp: p.hp, armor: p.armor, overshield: p.overshield, cloak: clamp(p.cloakUntil - this.tick, 0, 65535),
        respawn: !p.alive && p.respawnAt > this.tick ? p.respawnAt - this.tick : 0,
        sim: p.sim,
      },
      bomb: hideCarrier ? { ...b, carrier: NOBODY, x: 0, y: 0, z: 0 } : b,
      zone: z ? { ...z, moves: Math.min(z.moves, 65535) } : null,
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
    for (const p of this.players.values()) {
      if (p.alive) p.record(this.tick);
      if (this.tick >= p.overshieldUntil) p.overshield = 0;
    }
    this.powers.step();
    this.items.step();
    if (this.phase !== Phase.MatchEnd) this.mode.step();
    else if (this.phaseOver) { this.resetMatch(); this.newWarmup(); }
    this.flush();
  }

  private stepConnection(p: Player): void {
    if (p.connected) return;
    const gone = this.tick - p.disconnectedAt;
    if (!p.absent && gone > secs(RECONNECT.bodySeconds)) { p.absent = true; this.takeAway(p); this.dirty = true; }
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
        // Silence is not letting go: a key held through it is not a new press afterwards.
        const { buttons } = p;
        this.runCmd(p, { seq: p.lastSeq, buttons: buttons & ONCE, yaw: p.yaw, pitch: p.pitch, viewTick: this.tick });
        p.buttons = buttons;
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
    const pressed = c.buttons & ~p.buttons;
    p.buttons = c.buttons;
    p.using = false;
    const charge = (c.buttons & Btn.Use) !== 0 && this.mode.useCharge?.(p) === true;
    // Working on the charge keeps both hands full.
    if (!p.using && this.tick >= p.handsFree && this.phase !== Phase.MatchEnd) {
      if (pressed & Btn.Drop) { if (!this.mode.throwCharge?.(p)) this.items.dropHeld(p); }
      else if (pressed & Btn.Use && !charge) this.items.use(p);
    }

    const ev = stepPlayer(this.map.move, p.sim, c, { ...phaseAllows(this.phase, this.options.mode), busy: p.using }, p.idx);
    if (ev.reloadStarted && this.tick >= p.cloakUntil) this.broadcast({ k: 'reload', p: p.idx }, p);
    if (ev.landed > 13) {
      const dmg = Math.round((ev.landed - 13) * 9);
      this.hurt(p, null, { raw: dmg, health: dmg, armor: 0 }, 'legs', 'fall', 0, 0);
      if (!p.alive) return;
    }
    if (ev.throwStarted || ev.shot) p.shieldUntil = p.cloakUntil = 0;
    if (ev.ability) this.powers.ability(p, ev.ability);
    if (ev.power) this.powers.power(p, ev.power);
    if (ev.threw) this.powers.throwNade(p, ev.threw);
    if (ev.shot) this.fire(p, ev.shot, c.viewTick);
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

  /**
   * Where something dropped by a player comes to rest. It travels as a crouched body would,
   * so it always ends up where somebody can reach it.
   */
  settle(p: Player, dx = 0, dz = 0): Vec3 {
    const at = { x: p.sim.x, y: p.sim.y, z: p.sim.z }, w = this.map.move, h = bodyHeight(1);
    if (dx !== 0 || dz !== 0) {
      moveAxis(w, at, h, 'y', PLAYER.stepHeight);
      moveAxis(w, at, h, 'x', dx);
      moveAxis(w, at, h, 'z', dz);
    }
    moveAxis(w, at, h, 'y', -20);
    // Lie on the floor under the middle, unless that is far below the edge it hangs over.
    const down = this.map.rays.raycast({ x: at.x, y: at.y + 0.5, z: at.z }, { x: 0, y: -1, z: 0 }, 1.7);
    return { x: at.x, y: down ? at.y + 0.5 - down.t : at.y, z: at.z };
  }

  /** Height of the floor below a point. */
  floorUnder(at: Vec3): number {
    // A hair off, so a point right above the seam between two boxes does not fall through.
    const h = this.map.rays.raycast({ x: at.x + 0.007, y: at.y + 0.05, z: at.z + 0.007 }, { x: 0, y: -1, z: 0 }, 200);
    return h ? at.y + 0.05 - h.t : at.y;
  }

  /* ================================================================ */
  /* Combat                                                            */
  /* ================================================================ */

  sameSide(a: Player, b: Player): boolean { return isTeamMode(this.options.mode) && a.team === b.team; }

  source(owner: Player): Source { return { owner, team: owner.team }; }
  /** Who gets the credit: the owner, dead or alive, as long as they are still in the room. */
  creditor(src: Source): Player | null { return this.players.get(src.owner.idx) === src.owner ? src.owner : null; }
  /** Explosives and fire hurt enemies of whoever set them off, and themselves, but never teammates. */
  harms(src: Source, p: Player): boolean {
    return p.alive && (p === src.owner || !isTeamMode(this.options.mode) || p.team !== src.team);
  }

  /** Whether any part of a player is in the open as seen from a point: feet, chest or head. */
  exposed(at: Vec3, p: Player): boolean {
    const { x, y, z, crouch } = p.sim, h = bodyHeight(crouch), { rays } = this.map;
    return rays.clear(at, { x, y: y + h * 0.65, z }) || rays.clear(at, { x, y: y + h - 0.1, z }) || rays.clear(at, { x, y: y + 0.15, z });
  }

  /** Hurt everyone in the open around a point, less the further away they are. */
  blast(at: Vec3, src: Source, cause: Cause, b: { radius: number; damage: number; armorPen: number }, selfMult = 1): void {
    for (const p of this.players.values()) {
      const { x, y, z, crouch } = p.sim;
      const d = Math.hypot(x - at.x, clamp(at.y, y, y + bodyHeight(crouch)) - at.y, z - at.z);
      const raw = Math.round(b.damage * (1 - d / b.radius) * (p === src.owner ? selfMult : 1));
      if (raw <= 0 || !this.harms(src, p) || !this.exposed(at, p)) continue;
      const through = p.armor > 0 ? Math.round(raw * b.armorPen) : raw, flat = Math.hypot(x - at.x, z - at.z) || 1;
      this.hurt(p, this.creditor(src), { raw, health: through, armor: Math.min(p.armor, Math.ceil((raw - through) / 2)) }, 'body', cause, (x - at.x) / flat, (z - at.z) / flat);
    }
  }

  private fire(p: Player, shot: Shot, viewTick: number): void {
    this.broadcast({
      k: 'shot', p: p.idx, w: shot.weapon, h: shot.heavy,
      o: [r2(shot.eye.x), r2(shot.eye.y), r2(shot.eye.z)],
      y: +shot.yaw.toFixed(4), x: +shot.pitch.toFixed(4), s: shot.seed, sp: +shot.spread.toFixed(4),
    }, p);

    // Lag compensation: test against where the shooter saw everyone, within limits.
    const at = Math.max(this.tick - MAX_REWIND_TICKS, Math.min(this.tick - 1, viewTick));
    const targets = this.list().filter((q) => q !== p && q.alive && !this.sameSide(p, q)).map((q) => ({ q, pose: q.poseAt(at) }));
    const def = WEAPONS[shot.weapon];
    if (shot.weapon === 'knife') return this.stab(p, shot, targets);

    const hits = new Map<Player, Damage & { zone: HitZone; at: Vec3; dir: Vec3 }>();
    for (const d of pelletDirs(shot.yaw, shot.pitch, shot.spread, shot.seed, def.pellets)) {
      let reach = this.map.rays.raycast(shot.eye, d, def.range)?.t ?? def.range;
      let best: { q: Player; zone: HitZone } | null = null;
      for (const { q, pose } of targets) {
        const h = rayPlayer(shot.eye, d, reach, pose);
        if (h) { reach = h.t; best = { q, zone: h.zone }; }
      }
      if (!best) continue;
      const prev = hits.get(best.q);
      const dmg = blow(def, def.damage, best.zone, reach, best.q.armor - (prev?.armor ?? 0));
      if (prev) {
        prev.raw += dmg.raw; prev.health += dmg.health; prev.armor += dmg.armor;
        if (best.zone === 'head') prev.zone = 'head';
      } else {
        const point = { x: shot.eye.x + d.x * reach, y: shot.eye.y + d.y * reach, z: shot.eye.z + d.z * reach };
        hits.set(best.q, { ...dmg, zone: best.zone, at: point, dir: d });
      }
    }
    for (const [q, h] of hits) {
      this.splash(q, h.at, h.zone);
      this.hurt(q, p, h, h.zone, shot.weapon, h.dir.x, h.dir.z);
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
    const e = shot.eye, d = hit.d;
    this.splash(hit.q, { x: e.x + d.x * reach, y: e.y + d.y * reach, z: e.z + d.z * reach }, 'body');
    this.hurt(hit.q, p, blow(def, base, 'body', 0, hit.q.armor), 'body', 'knife', d.x, d.z);
  }

  /** Blood says who was hit, so while that is a secret only those who can see it are told. */
  private splash(victim: Player, at: Vec3, zone: HitZone): void {
    const e: GameEvent = { k: 'blood', at: [r2(at.x), r2(at.y), r2(at.z)], zone, victim: victim.idx };
    if (!this.mode.secret) return this.broadcast(e);
    for (const q of this.players.values()) if (q === victim || this.map.rays.clear(eyeOf(q.sim), at)) this.emit(q, e);
  }

  /** The only place where anybody loses health. `by` is null when there is nobody to blame. */
  hurt(victim: Player, by: Player | null, d: Damage, zone: HitZone, cause: Cause, dx: number, dz: number): void {
    if (!victim.alive || this.tick < victim.shieldUntil || this.phase === Phase.MatchEnd || this.phase === Phase.Freeze) return;
    // An Aegis shield soaks up the whole blow. Only what is left over meets armor and health.
    const soaked = Math.min(victim.overshield, d.raw), left = soaked > 0 ? 1 - soaked / d.raw : 1;
    victim.overshield -= soaked;
    const dealt = Math.min(victim.hp, Math.round(d.health * left)), armor = Math.round(d.armor * left);
    victim.hp -= dealt;
    victim.armor = Math.max(0, victim.armor - armor);
    const kill = victim.hp <= 0, attacker = by === victim ? null : by;
    if (attacker) {
      attacker.damage += dealt;
      victim.damageFrom.set(attacker.idx, (victim.damageFrom.get(attacker.idx) ?? 0) + dealt);
      this.emit(attacker, { k: 'hit', victim: victim.idx, dmg: dealt + soaked, zone, kill, armor: armor + soaked > 0 });
    }
    this.emit(victim, { k: 'hurt', from: this.mode.secret ? NOBODY : by?.idx ?? NOBODY, dmg: dealt + soaked, dx: r2(dx), dz: r2(dz) });
    if (kill) this.kill(victim, attacker, cause, zone === 'head', dx, dz);
  }

  private kill(victim: Player, killer: Player | null, cause: Cause, head: boolean, dx: number, dz: number): void {
    const secret = this.mode.secret === true, team = isTeamMode(this.options.mode);
    victim.deaths++;
    let assist = NOBODY, most = 34;
    for (const [idx, dmg] of victim.damageFrom) {
      if (idx !== killer?.idx && dmg > most && this.players.has(idx)) { assist = idx; most = dmg; }
    }
    if (assist !== NOBODY) this.players.get(assist)!.assists++;
    if (killer) {
      killer.kills++;
      if (head) killer.headshots++;
      // Somebody who changed sides while their grenade was in the air has not beaten an enemy.
      if (!team || killer.team !== victim.team) killer.sim.boost = Math.min(STREAK_KILLS, killer.sim.boost + 1);
    }
    const e: GameEvent = {
      k: 'kill', killer: killer?.idx ?? NOBODY, victim: victim.idx, assist: secret ? NOBODY : assist, w: cause, head, dx: r2(dx), dz: r2(dz),
    };
    const hidden: GameEvent = { k: 'kill', killer: NOBODY, victim: victim.idx, assist: NOBODY, w: 'unknown', head: false, dx: 0, dz: 0, secret: true };
    for (const q of this.players.values()) this.emit(q, secret && q !== victim && q !== killer ? hidden : e);
    this.mode.onKill?.(victim, killer, cause);
    this.items.dropFrom(victim);
    victim.down();
    this.mode.onDown?.(victim);
    // A streak is broken by dying where people come back at once. One life per round is rarely enough for three kills.
    if (!isRoundMode(this.options.mode) && victim.sim.boost < STREAK_KILLS) victim.sim.boost = 0;
    victim.respawnAt = this.nextRespawn();
    // A roster sent out of turn would tell everyone that something happened.
    if (secret) { victim.needsRoster = true; if (killer) killer.needsRoster = true; } else this.dirty = true;
  }

  /* ================================================================ */
  /* Spawning                                                          */
  /* ================================================================ */

  /** Tick at which somebody who drops out now returns, or 0 when that takes a new round. */
  private nextRespawn(): number {
    if (this.phase === Phase.Warmup || this.phase === Phase.Countdown || this.options.mode === 'deathmatch') return this.tick + secs(DM.respawnSeconds);
    return this.options.mode === 'hotspot' ? this.tick + secs(HOTSPOT.respawnSeconds) : 0;
  }

  spawn(p: Player): void {
    const s = this.mode.spawnPoint(p), { primary, secondary, ability } = p.loadout, { boost } = p.sim;
    p.down();
    p.sim = createSim(primary, secondary, ability);
    p.sim.x = s.x; p.sim.y = s.y; p.sim.z = s.z;
    p.sim.draw = WEAPONS[primary].drawTime;
    p.sim.boost = boost;
    p.yaw = p.spawnYaw = s.yaw;
    p.pitch = 0;
    p.hp = HEALTH_MAX; p.armor = ARMOR_MAX;
    p.alive = true; p.absent = false;
    p.spawnId = (p.spawnId + 1) & 255;
    p.respawnAt = 0;
    p.shieldUntil = isRoundMode(this.options.mode) ? 0 : this.tick + secs(DM.protectionSeconds);
    p.damageFrom.clear();
    p.clearHistory(this.tick);
    p.record(this.tick);
    this.broadcast({ k: 'spawn', p: p.idx });
    this.dirty = true;
  }

  respawnWaiting(): void {
    for (const p of this.players.values()) {
      if (p.deployed && !p.alive && p.connected && this.tick >= p.respawnAt) this.spawn(p);
    }
  }

  /** Put everyone back at a spawn, whatever state they were in. */
  respawnEveryone(): void {
    for (const p of this.players.values()) { p.down(); p.respawnAt = 0; }
    this.respawnWaiting();
  }

  /* ================================================================ */
  /* Match flow, as far as all modes share it                          */
  /* ================================================================ */

  setPhase(phase: Phase, seconds: number): void {
    this.phase = phase;
    this.phaseEnd = seconds > 0 ? this.tick + secs(seconds) : 0;
    this.markDirty(true);
  }

  get phaseOver(): boolean { return this.phaseEnd > 0 && this.tick >= this.phaseEnd; }
  /** Keep the phase going for at least this much longer. */
  holdPhase(seconds: number): void { this.phaseEnd = Math.max(this.phaseEnd, this.tick + secs(seconds)); }

  private resetMatch(): void {
    this.scoreA = this.scoreD = this.round = this.goal = 0;
    this.mode.reset();
    this.items.clear();
    this.setPhase(Phase.Warmup, 0);
  }

  /** Free play until enough players are in, then a short countdown to `start`. */
  stepWarmup(ready: boolean, start: () => void): void {
    this.respawnWaiting();
    if (this.phase === Phase.Warmup) { if (ready) this.setPhase(Phase.Countdown, this.rules.warmupCountdownSeconds); }
    else if (!ready) this.setPhase(Phase.Warmup, 0);
    else if (this.phaseOver) start();
  }

  /** Too few players left to go on. */
  abandon(): void {
    this.broadcast({ k: 'notice', text: 'Not enough players. Back to warm-up.' });
    this.resetMatch();
    this.respawnWaiting();
  }

  /** Scores back to zero and an empty field. The mode decides how play begins. */
  startMatch(goal: number): void {
    this.scoreA = this.scoreD = this.round = 0;
    this.goal = goal;
    for (const p of this.players.values()) p.resetStats();
    this.powers.clear();
    this.items.clear();
    this.broadcast({ k: 'matchStart' });
  }

  /** A new round with everyone alive again and nothing left over from the last one. */
  beginRound(freezeSeconds: number): void {
    this.round++;
    this.powers.clear();
    this.items.clear();
    this.setPhase(Phase.Freeze, freezeSeconds);
    this.respawnEveryone();
  }

  finishMatch(winner: Team, winnerIdx: number): void {
    const { mode, map } = this.options;
    this.setPhase(Phase.MatchEnd, this.rules.matchEndSeconds);
    this.broadcast({ k: 'matchEnd', winner, winnerIdx });
    this.onMatchEnd({
      mode, map,
      players: this.deployed().map((p) => ({
        guestId: p.guestId, name: p.name, kills: p.kills, deaths: p.deaths,
        won: isTeamMode(mode) ? p.team === winner : p.idx === winnerIdx,
      })),
    });
  }

  /** Everyone still here starts the next warm-up fresh. */
  private newWarmup(): void {
    for (const p of this.players.values()) p.resetStats();
    this.respawnEveryone();
  }

  /* ================================================================ */
  /* Output                                                            */
  /* ================================================================ */

  private flush(): void {
    const due = this.urgent || this.tick % 6 === 0, roster = this.dirty && due;
    if (roster) this.dirty = this.urgent = false;
    const news = this.items.changed ? this.items.view() : null;
    this.items.changed = false;
    // Without secrets everyone gets the same roster.
    let common: RoomState | null = null;
    const snap = this.tick % SNAPSHOT_EVERY === 0;
    for (const p of this.players.values()) {
      if (!p.connected) continue;
      if (roster || (p.needsRoster && due)) {
        p.needsRoster = false;
        p.sink.send('room:state', this.mode.secret ? this.state(p) : common ??= this.state(p));
      }
      if (p.deployed && (news || p.needsWorld)) {
        p.needsWorld = false;
        p.outbox.push({ k: 'world', items: news ?? this.items.view() });
      }
      if (p.outbox.length) {
        if (p.deployed) p.sink.send('ev', p.outbox.slice());
        p.outbox.length = 0;
      }
      if (snap && p.deployed) this.sendSnapshot(p);
    }
  }
}
