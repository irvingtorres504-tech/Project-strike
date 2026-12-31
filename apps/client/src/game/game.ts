import {
  areaAt, BombState, bombAction, Btn, clamp, CMDS_PER_PACKET, copySim, createSim, currentSpread, decodeSnapshot, encodeCmds,
  eyeHeight, heldWeapon, INTERP_TICKS, lerp, lerpAngle, loadMap, MAX_CMDS_PER_PACKET, pelletDirs, Phase, phaseAllows, PLAYER,
  rayPlayer, stepPlayer, TICK_DT, TICK_RATE, viewDir, weaponFromIndex, WEAPONS,
  type BombSnap, type Cmd, type GameEvent, type LoadedMap, type MapBox, type MapId, type PlayerSim, type Shot, type Snapshot,
  type Team, type Vec3, type WeaponId,
} from '@strike/shared';
import { audio, type PlayOpts } from '../audio/engine.ts';
import { app, me, nameOf, rosterOf } from '../state/app.ts';
import { HUD_INITIAL, live, setHud, useHud, type Banner, type FeedItem } from '../state/hud.ts';
import { settings } from '../state/settings.ts';
import { input } from './input.ts';

/** Another player as drawn this frame. */
export interface RemoteView {
  idx: number;
  team: Team;
  x: number; y: number; z: number;
  yaw: number; pitch: number; crouch: number;
  vx: number; vz: number;
  weapon: WeaponId;
  grounded: boolean; ads: boolean; reloading: boolean; using: boolean; shielded: boolean;
  hp: number;
  firedAt: number;
  /** Frame counter value when last present in a snapshot. */
  frame: number;
  stride: number;
}

export interface Corpse {
  id: number; team: Team; weapon: WeaponId;
  x: number; y: number; z: number; yaw: number;
  dx: number; dz: number; at: number;
}

/** Things the renderer reacts to. Drained once per frame. */
export type Fx =
  | { t: 'tracer'; from: Vec3 | null; to: Vec3; shooter: number }
  | { t: 'impact'; at: Vec3; n: Vec3; mat: string }
  | { t: 'blood'; at: Vec3 }
  | { t: 'flash'; at: Vec3 | null; shooter: number; weapon: WeaponId }
  | { t: 'casing'; at: Vec3; yaw: number; weapon: WeaponId }
  | { t: 'explosion'; at: Vec3 }
  | { t: 'dust'; at: Vec3 };

/** What the first-person weapon needs to animate. */
export interface ViewWeapon {
  id: WeaponId;
  ads: number;
  /** 1 just drawn, 0 ready. */
  draw: number;
  /** 0-1 progress of the current reload, or -1. */
  reload: number;
  shotAt: number;
  shotHeavy: boolean;
  cooldown: number;
  speed: number;
  grounded: boolean;
  bob: number;
  landAt: number;
  visible: boolean;
}

const SNAP_KEEP = 24;
const RELOAD_CUES = [{ at: 0.12, name: 'mag_out', gain: 0.6 }, { at: 0.55, name: 'mag_in', gain: 0.7 }, { at: 0.8, name: 'bolt', gain: 0.6 }];

class Game {
  map: LoadedMap | null = null;
  mapId: MapId | null = null;
  myIdx = -1;
  /** In the match, as opposed to browsing menus over the scenery. */
  active = false;
  rtt = 0;
  sendInput: (packet: ArrayBuffer) => void = () => {};

  /* Prediction */
  sim: PlayerSim = createSim();
  private prev: PlayerSim = createSim();
  private pending: Cmd[] = [];
  private outgoing: Cmd[] = [];
  /** Only ever grows while the page is open: the server ignores numbers it has already passed. */
  private seq = 0;
  private acc = 0;
  private spawnId = -1;
  /** Spawn whose starting direction has been applied to the view. */
  private viewId = -1;
  /** The end-of-match phase has been seen. */
  private ending = false;
  private err = { x: 0, y: 0, z: 0 };
  private stepLift = 0;
  /** Until when a tapped reload is still wanted. */
  private reloadBy = -1;
  /** Next sound of the reload in progress. */
  private cue = RELOAD_CUES.length;
  private noteTimer: ReturnType<typeof setTimeout> | undefined;
  alive = false;

  /* Snapshots */
  private snaps: Snapshot[] = [];
  private clock: number | null = null;
  private jitter = 0;
  private interp = INTERP_TICKS;
  last: Snapshot | null = null;
  readonly remotes = new Map<number, RemoteView>();
  readonly corpses: Corpse[] = [];
  /** Tick of each player's last death: older snapshots still show them standing. */
  private readonly fell = new Map<number, number>();
  bomb: BombSnap = { state: BombState.None, carrier: 255, x: 0, y: 0, z: 0, timer: 0, progress: 0, actor: 255 };
  readonly fx: Fx[] = [];

  /* Camera */
  readonly cam = { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 74, zoom: 1 };
  readonly view: ViewWeapon = {
    id: 'rifle', ads: 0, draw: 0, reload: -1, shotAt: -9, shotHeavy: false, cooldown: 0, speed: 0, grounded: true, bob: 0, landAt: -9, visible: false,
  };
  shake = 0;
  private frame = 0;
  time = 0;
  private diedAt = -99;
  private deathView = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  private killer = 255;
  private spectate = -1;
  private stride = 0;
  private ids = 0;
  private beepAt = 0;
  private keyAt = 0;
  private lastSecond = -1;
  private fpsAcc = 0; private fpsN = 0;

  /* ================================================================ */
  /* Lifecycle                                                         */
  /* ================================================================ */

  /** `resumed` keeps the direction the player was looking in when the same life goes on. */
  enterRoom(map: MapId, idx: number, resumed = false): void {
    if (!resumed) this.viewId = -1;
    audio.setAmbient(null);
    this.mapId = map;
    this.map = loadMap(map);
    this.myIdx = idx;
    this.active = false;
    this.resetNet();
    useHud.setState({ ...HUD_INITIAL });
  }

  leaveRoom(): void {
    this.active = false;
    this.myIdx = -1;
    this.resetNet();
    useHud.setState({ ...HUD_INITIAL });
    audio.setAmbient(null);
  }

  begin(): void {
    this.active = true;
    input.onPrimaryClick = () => { if (!this.alive) this.nextSpectate(); };
    audio.setAmbient(this.mapId);
  }

  /** Connection lost: freeze the picture, forget the clock. */
  pauseNet(): void { this.pending = []; this.outgoing = []; this.clock = null; }

  private resetNet(): void {
    this.snaps = []; this.last = null; this.clock = null; this.jitter = 0; this.interp = INTERP_TICKS;
    this.pending = []; this.outgoing = []; this.acc = 0; this.spawnId = -1;
    this.alive = false; this.ending = false;
    this.remotes.clear(); this.fell.clear(); this.corpses.length = 0; this.fx.length = 0;
    this.bomb = { state: BombState.None, carrier: 255, x: 0, y: 0, z: 0, timer: 0, progress: 0, actor: 255 };
    this.diedAt = -99; this.spectate = -1;
    live.hurt.length = 0;
  }

  /* ================================================================ */
  /* Network in                                                        */
  /* ================================================================ */

  onSnapshot(data: ArrayBuffer): void {
    if (!this.map) return;
    const s = decodeSnapshot(data);
    if (this.last && s.tick <= this.last.tick) return;
    const now = performance.now() * (TICK_RATE / 1000);
    const est = s.tick - now;
    if (this.clock === null || Math.abs(est - this.clock) > 60) { this.clock = est; this.jitter = 0; } else {
      // Track the fastest deliveries: anything later is jitter, not clock drift.
      const d = est - this.clock;
      this.clock += d * (d > 0 ? 0.2 : 0.02);
      this.jitter = Math.max(this.jitter * 0.99, -d);
    }
    this.snaps.push(s);
    if (this.snaps.length > SNAP_KEEP) this.snaps.shift();
    this.last = s;
    this.bomb = s.bomb;
    this.trackResult(s.phase);
    if (s.self) this.reconcile(s);
  }

  /**
   * The final result arrives as an event, up to two ticks before the first snapshot of the end phase.
   * So it is only cleared once that phase has been seen and is over, never because it has not started yet.
   */
  private trackResult(phase: Phase): void {
    if (phase === Phase.MatchEnd) {
      this.ending = true;
      const room = app().room;
      if (useHud.getState().result || !room) return;
      // Joined or reconnected while the results were up: work them out from the scores.
      const top = [...room.players].filter((p) => p.deployed).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)[0];
      useHud.setState({ result: room.mode === 'bomb' ? { winner: room.scoreAttackers > room.scoreDefenders ? 'attackers' : 'defenders', winnerIdx: 255 } : { winner: 'none', winnerIdx: top?.idx ?? 255 } });
    } else if (this.ending) {
      this.ending = false;
      useHud.setState({ result: null });
    }
  }

  /** Restart from the server's state and replay every input it has not seen yet. */
  private reconcile(s: Snapshot): void {
    const self = s.self!;
    if (self.alive && self.spawnId !== this.spawnId) {
      this.spawnId = self.spawnId;
      this.pending = []; this.outgoing = [];
      this.sim = copySim(self.sim);
      this.prev = copySim(self.sim);
      this.err = { x: 0, y: 0, z: 0 };
      this.stepLift = 0; this.reloadBy = -1;
      // Reconnecting within the same life keeps the view where it was.
      if (self.spawnId !== this.viewId) { this.viewId = self.spawnId; input.yaw = self.spawnYaw; input.pitch = 0; }
      this.spectate = -1;
      if (!this.alive) setHud({ death: null });
      this.alive = true;
      return;
    }
    if (!self.alive) { this.alive = false; this.pending = []; this.sim = copySim(self.sim); return; }
    this.alive = true;
    while (this.pending.length && this.pending[0]!.seq <= s.ack) this.pending.shift();
    const fixed = copySim(self.sim);
    const allow = phaseAllows(s.phase);
    for (const c of this.pending) {
      stepPlayer(this.map!.move, fixed, c, { ...allow, busy: this.busy(c.buttons, fixed) }, this.myIdx);
    }
    const dx = this.sim.x - fixed.x, dy = this.sim.y - fixed.y, dz = this.sim.z - fixed.z;
    if (Math.hypot(dx, dy, dz) < 2.5) {
      // Hide small corrections by easing the camera into them.
      this.err.x += dx; this.err.y += dy; this.err.z += dz;
      this.prev.x -= dx; this.prev.y -= dy; this.prev.z -= dz;
    } else { this.err = { x: 0, y: 0, z: 0 }; this.prev = copySim(fixed); }
    this.sim = fixed;
  }

  private busy(buttons: number, sim: PlayerSim): boolean {
    if (!(buttons & Btn.Use) || !this.map) return false;
    const act = bombAction(this.map, me()?.team ?? 'none', this.myIdx, sim, this.bomb, this.last?.phase ?? Phase.Warmup);
    return act !== null && (this.bomb.actor === 255 || this.bomb.actor === this.myIdx);
  }

  onEvents(events: GameEvent[]): void {
    for (const e of events) this.onEvent(e);
  }

  private onEvent(e: GameEvent): void {
    switch (e.k) {
      case 'shot': {
        const r = this.remotes.get(e.p);
        if (r) r.firedAt = this.time;
        const eye = { x: e.o[0], y: e.o[1], z: e.o[2] };
        this.shotEffects({ weapon: e.w, heavy: e.h, seed: e.s, yaw: e.y, pitch: e.x, spread: e.sp, eye }, e.p);
        break;
      }
      case 'reload': {
        const r = this.remotes.get(e.p);
        if (r) this.play3d('mag_out', r, { gain: 0.5, near: 2 });
        break;
      }
      case 'hit':
        live.hitAt = this.time; live.hitHead = e.zone === 'head'; live.hitKill = e.kill;
        audio.play(e.zone === 'head' ? 'hit_head' : 'hit', { gain: e.zone === 'head' ? 0.8 : 0.6 });
        if (e.kill) audio.play('kill', { gain: 0.6, delay: 0.05 });
        break;
      case 'hurt':
        live.hurt.push({ at: this.time, dx: e.dx, dz: e.dz, dmg: e.dmg });
        if (live.hurt.length > 6) live.hurt.shift();
        this.shake = Math.min(1, this.shake + e.dmg / 60);
        audio.play('hurt', { gain: Math.min(1, 0.4 + e.dmg / 80) });
        break;
      case 'blood': {
        const at = { x: e.at[0], y: e.at[1], z: e.at[2] };
        if (e.victim !== this.myIdx) this.fx.push({ t: 'blood', at });
        break;
      }
      case 'kill': this.onKill(e); break;
      case 'spawn':
        // Bodies are cleared as their owner returns.
        if (e.p === this.myIdx) setHud({ death: null });
        break;
      case 'matchStart':
        this.corpses.length = 0;
        useHud.setState({ feed: [], result: null });
        this.banner('Match start', app().room?.mode === 'bomb' ? 'Good luck' : 'Free-for-all', 'neutral');
        audio.play('round_start', { gain: 0.8 });
        break;
      case 'roundStart': {
        this.corpses.length = 0;
        useHud.setState({ result: null, death: null });
        const team = me()?.team ?? 'none';
        const mission = team === 'attackers' ? 'Plant the charge at A or B' : 'Hold both sites';
        this.banner(e.swapped ? 'Sides swapped' : `Round ${e.round}`, mission, team);
        audio.play('round_start', { gain: 0.75 });
        break;
      }
      case 'roundLive': audio.play('round_live', { gain: 0.6 }); break;
      case 'roundEnd': {
        const why = { elimination: 'Enemy team eliminated', time: 'Time ran out', exploded: 'Target destroyed', defused: 'Charge defused', forfeit: 'Opponents left' }[e.reason];
        this.banner(e.winner === 'attackers' ? 'Attackers win the round' : 'Defenders win the round', why, e.winner);
        audio.play(me()?.team === e.winner ? 'round_win' : 'round_lose', { gain: 0.8, delay: 0.25 });
        break;
      }
      case 'matchEnd':
        useHud.setState({ result: { winner: e.winner, winnerIdx: e.winnerIdx }, banner: null });
        audio.play('match_end', { gain: 0.85 });
        break;
      case 'bombPicked': if (e.p === this.myIdx) { this.banner('You have the charge', 'Hold E inside a bombsite', 'attackers'); audio.play('mag_in', { gain: 0.6 }); } break;
      case 'bombDropped': if (me()?.team === 'attackers') this.note('The charge was dropped'); break;
      case 'bombPlanted':
        this.banner(`Charge planted at ${e.site}`, me()?.team === 'defenders' ? 'Get there and defuse it' : 'Protect it', 'attackers');
        audio.play('bomb_planted', { gain: 0.8 });
        this.beepAt = 0;
        break;
      case 'bombDefused': audio.play('defused', { gain: 0.8 }); break;
      case 'bombExploded': {
        const at = { x: e.at[0], y: e.at[1], z: e.at[2] };
        this.fx.push({ t: 'explosion', at });
        const d = Math.hypot(at.x - this.cam.x, at.z - this.cam.z);
        this.shake = Math.max(this.shake, clamp(1.6 - d / 40, 0.25, 1.4));
        audio.play('explosion', { at, near: 18, gain: 1.5 });
        break;
      }
      case 'notice': this.note(e.text); break;
    }
  }

  private onKill(e: Extract<GameEvent, { k: 'kill' }>): void {
    const mine = e.killer === this.myIdx || e.victim === this.myIdx;
    const item: FeedItem = {
      id: ++this.ids,
      killer: e.killer === 255 ? '' : nameOf(e.killer), killerTeam: rosterOf(e.killer)?.team ?? 'none',
      assist: e.assist === 255 ? '' : nameOf(e.assist),
      victim: nameOf(e.victim), victimTeam: rosterOf(e.victim)?.team ?? 'none',
      weapon: e.w, head: e.head, mine,
    };
    useHud.setState((s) => ({ feed: [...s.feed.slice(-5), item] }));
    setTimeout(() => useHud.setState((s) => ({ feed: s.feed.filter((f) => f.id !== item.id) })), 6000);

    if (e.victim === this.myIdx) {
      this.alive = false;
      this.killer = e.killer;
      this.diedAt = this.time;
      this.deathView = { x: this.cam.x, y: this.cam.y, z: this.cam.z, yaw: input.yaw, pitch: input.pitch };
      setHud({
        death: { by: e.killer === 255 ? '' : nameOf(e.killer), team: rosterOf(e.killer)?.team ?? 'none', weapon: e.w, head: e.head, hp: 0 },
        scoped: false,
      });
      this.addCorpse(this.myIdx, this.sim.x, this.sim.y, this.sim.z, input.yaw, heldWeapon(this.sim), e.dx, e.dz);
    } else {
      const r = this.remotes.get(e.victim);
      if (r) {
        this.addCorpse(e.victim, r.x, r.y, r.z, r.yaw, r.weapon, e.dx, e.dz);
        this.remotes.delete(e.victim);
      }
      this.fell.set(e.victim, this.last?.tick ?? 0);
    }
  }

  private addCorpse(idx: number, x: number, y: number, z: number, yaw: number, weapon: WeaponId, dx: number, dz: number): void {
    // Bodies killed in mid-air come to rest on whatever is below.
    const down = this.map?.rays.raycast({ x, y: y + 0.5, z }, { x: 0, y: -1, z: 0 }, 30);
    this.corpses.push({ id: ++this.ids, team: rosterOf(idx)?.team ?? 'none', weapon, x, y: down ? y + 0.5 - down.t : y, z, yaw, dx, dz, at: this.time });
    if (this.corpses.length > 10) this.corpses.shift();
  }

  /** A short line under the crosshair. */
  private note(text: string): void {
    setHud({ notice: text });
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => setHud({ notice: '' }), 3500);
  }

  private banner(title: string, sub: string, tone: Banner['tone']): void {    const b: Banner = { id: ++this.ids, title, sub, tone };
    useHud.setState({ banner: b });
    setTimeout(() => { if (useHud.getState().banner?.id === b.id) useHud.setState({ banner: null }); }, 3400);
  }

  /* ================================================================ */
  /* Frame                                                             */
  /* ================================================================ */

  update(dt: number): void {
    dt = Math.min(dt, 0.25);
    this.time += dt;
    this.frame++;
    this.fpsAcc += dt; this.fpsN++;
    if (this.fpsAcc > 0.5) { setHud({ fps: Math.round(this.fpsN / this.fpsAcc), ping: Math.round(this.rtt) }); this.fpsAcc = 0; this.fpsN = 0; }
    if (!this.active || !this.map) return;

    if (this.alive) {
      this.acc += dt;
      let n = 0;
      while (this.acc >= TICK_DT) {
        this.acc -= TICK_DT;
        // After a long hitch, drop time rather than flooding the server.
        if (++n <= 12) this.tick();
      }
    } else { this.acc = 0; input.sample(); }

    this.interpolate(dt);
    this.updateCamera(dt);
    this.updateBombAudio();
    this.syncHud();
    audio.setListener(this.cam.x, this.cam.y, this.cam.z, this.cam.yaw, this.cam.pitch);
  }

  private renderTick(): number {
    if (this.clock === null) return this.last?.tick ?? 0;
    // One snapshot interval plus observed jitter, eased so playback never stutters.
    const want = clamp(4 + this.jitter * 1.25, 5, 14);
    this.interp += clamp(want - this.interp, -0.01, 0.05);
    return performance.now() * (TICK_RATE / 1000) + this.clock - this.interp;
  }

  /** A quick tap of the reload key while a shot is still cycling is kept until the weapon can act on it. */
  private rememberReload(buttons: number): number {
    const s = this.sim, k = s.slot as 0 | 1;
    if (buttons & (Btn.Slot1 | Btn.Slot2 | Btn.Slot3)) this.reloadBy = -1;
    if (buttons & Btn.Reload && s.slot < 2 && s.reload === 0 && s.mag[k] < WEAPONS[heldWeapon(s)].mag && s.reserve[k] > 0) this.reloadBy = this.time + 2;
    return this.time < this.reloadBy ? buttons | Btn.Reload : buttons;
  }

  private tick(): void {
    const c: Cmd = {
      seq: ++this.seq, buttons: this.rememberReload(input.sample()),
      yaw: Math.fround(input.yaw), pitch: Math.fround(input.pitch), viewTick: Math.fround(this.renderTick()),
    };
    this.pending.push(c);
    if (this.pending.length > 120) this.pending.shift();
    this.outgoing.push(c);
    if (this.outgoing.length >= CMDS_PER_PACKET) {
      this.sendInput(encodeCmds(this.outgoing.slice(-MAX_CMDS_PER_PACKET)));
      this.outgoing = [];
    }

    this.prev = copySim(this.sim);
    const s = this.sim, y = s.y, was = s.grounded;
    const ev = stepPlayer(this.map!.move, s, c, { ...phaseAllows(this.last?.phase ?? Phase.Warmup), busy: this.busy(c.buttons, s) }, this.myIdx);

    // Stairs move the body in steps; let the camera glide over them.
    if (was && s.grounded && Math.abs(s.y - y) > 0.02) this.stepLift = clamp(this.stepLift + y - s.y, -0.6, 0.6);
    if (ev.shot) this.localShot(ev.shot);
    if (ev.dryFire) audio.play('dry', { gain: 0.6 });
    if (ev.reloadStarted || ev.switched) this.reloadBy = -1;
    // Each sound waits for its moment, so a reload that is cut short falls silent.
    const gun = WEAPONS[heldWeapon(s)];
    if (ev.reloadStarted) this.cue = gun.perShell ? RELOAD_CUES.length : 0;
    if (s.reload > 0) {
      const done = 1 - s.reload / gun.reloadTime;
      for (let c = RELOAD_CUES[this.cue]; c && done >= c.at; c = RELOAD_CUES[++this.cue]) audio.play(c.name, { gain: c.gain });
    } else this.cue = RELOAD_CUES.length;
    if (ev.shellLoaded) audio.play('shell', { gain: 0.6, rate: 0.95 + Math.random() * 0.1 });
    if (ev.switched) audio.play('draw', { gain: 0.5 });
    if (ev.landed > 3) {
      this.view.landAt = this.time;
      audio.play('land', { gain: clamp(ev.landed / 14, 0.15, 0.7) });
      if (ev.landed > 6) this.fx.push({ t: 'dust', at: { x: s.x, y: s.y, z: s.z } });
    }
    const speed = Math.hypot(s.vx, s.vz);
    if (s.grounded && speed > PLAYER.noisySpeed) {
      this.stride += speed * TICK_DT;
      if (this.stride > 2.15) { this.stride = 0; this.footstep(s, true); }
    } else if (speed < 0.5) this.stride = 1.2;
  }

  /** Material under a point, for footsteps. */
  private surface(p: Vec3): 'concrete' | 'metal' | 'sand' | 'wood' {
    const w = this.map!.rays;
    const h = w.raycast({ x: p.x, y: p.y + 0.3, z: p.z }, { x: 0, y: -1, z: 0 }, 1.2);
    const mat = h ? (w.boxes[h.box] as MapBox).mat : 'concrete';
    if (mat === 'sand' || mat === 'canvas' || mat === 'sandstone') return 'sand';
    if (mat === 'wood' || mat === 'crate') return 'wood';
    if (mat === 'grate' || mat === 'steel' || mat === 'olive' || mat === 'rust' || mat.startsWith('container')) return 'metal';
    return 'concrete';
  }

  private footstep(p: Vec3, own: boolean): void {
    const name = `step_${this.surface(p)}${Math.floor(Math.random() * 3)}`;
    const rate = 0.93 + Math.random() * 0.14;
    if (own) audio.play(name, { gain: 0.22, rate });
    else this.play3d(name, p, { gain: 1.1, rate, near: 3.2 });
  }

  private play3d(name: string, at: Vec3, o: PlayOpts = {}): void {
    const head = { x: at.x, y: at.y + 1, z: at.z };
    audio.play(name, { ...o, at: head, muffled: !this.map!.rays.clear(this.cam, head) });
  }

  /* ---------------- Shooting: immediate local feedback ---------------- */

  private localShot(shot: Shot): void {
    this.view.shotAt = this.time;
    this.view.shotHeavy = shot.heavy;
    if (shot.weapon !== 'knife') this.shake = Math.min(1, this.shake + (shot.weapon === 'sniper' || shot.weapon === 'shotgun' ? 0.16 : 0.03));
    this.shotEffects(shot, this.myIdx);
  }

  private shotEffects(shot: Shot, shooter: number): void {
    const own = shooter === this.myIdx;
    const w = shot.weapon;
    if (w === 'knife') {
      const n = shot.heavy ? 'knife_heavy' : 'knife_swing';
      if (own) audio.play(n, { gain: 0.6 }); else this.play3d(n, shot.eye, { gain: 0.8 });
      return;
    }
    const rate = 0.97 + Math.random() * 0.06;
    if (own) audio.play(`fire_${w}`, { gain: 0.62, rate });
    else audio.play(`fire_${w}`, { gain: 1.35, rate, at: shot.eye, near: 9, muffled: !this.map!.rays.clear(this.cam, shot.eye) });
    if (own && w === 'shotgun') audio.play('pump', { gain: 0.6, delay: 0.3 });
    if (own && w === 'sniper') audio.play('bolt', { gain: 0.7, delay: 0.5 });

    this.fx.push({ t: 'flash', at: own ? null : shot.eye, shooter, weapon: w });
    const right = { x: Math.cos(shot.yaw), z: -Math.sin(shot.yaw) };
    this.fx.push({ t: 'casing', at: { x: shot.eye.x + right.x * 0.2, y: shot.eye.y - 0.16, z: shot.eye.z + right.z * 0.2 }, yaw: shot.yaw, weapon: w });

    const def = WEAPONS[w];
    let sounded = false;
    for (const d of pelletDirs(shot.yaw, shot.pitch, shot.spread, shot.seed, def.pellets)) {
      const hit = this.map!.rays.raycast(shot.eye, d, def.range);
      let reach = hit?.t ?? def.range, body = false;
      for (const r of this.remotes.values()) {
        if (r.idx === shooter) continue;
        const h = rayPlayer(shot.eye, d, reach, r);
        if (h) { reach = h.t; body = true; }
      }
      const to = { x: shot.eye.x + d.x * reach, y: shot.eye.y + d.y * reach, z: shot.eye.z + d.z * reach };
      this.fx.push({ t: 'tracer', from: own ? null : shot.eye, to, shooter });
      if (hit && !body) {
        const mat = (this.map!.rays.boxes[hit.box] as MapBox).mat;
        this.fx.push({ t: 'impact', at: to, n: { x: hit.nx, y: hit.ny, z: hit.nz }, mat });
        if (!sounded && Math.hypot(to.x - this.cam.x, to.y - this.cam.y, to.z - this.cam.z) < 30) {
          sounded = true;
          const metal = mat === 'steel' || mat === 'grate' || mat === 'corrugated' || mat.startsWith('container');
          audio.play(metal ? 'impact_metal' : 'impact', { at: to, gain: 0.6, near: 2, rate: 0.85 + Math.random() * 0.3 });
        }
      }
      // A round passing close to the head.
      if (!own && this.alive && def.pellets === 1) {
        const ex = this.cam.x - shot.eye.x, ey = this.cam.y - shot.eye.y, ez = this.cam.z - shot.eye.z;
        const along = ex * d.x + ey * d.y + ez * d.z;
        if (along > 3 && along < reach + 1 && Math.hypot(ex - d.x * along, ey - d.y * along, ez - d.z * along) < 1.2) audio.play('whizz', { gain: 0.5, rate: 0.9 + Math.random() * 0.3 });
      }
    }
  }

  /* ---------------- Other players ---------------- */

  private interpolate(dt: number): void {
    const t = this.renderTick();
    let a = this.snaps[0], b = a;
    for (const s of this.snaps) { if (s.tick <= t) a = s; b = s; if (s.tick > t) break; }
    if (!a || !b) return;
    const f = b.tick > a.tick ? clamp((t - a.tick) / (b.tick - a.tick), 0, 1) : 0;
    for (const o of b.others) {
      if (b.tick <= (this.fell.get(o.idx) ?? -1)) continue;
      const p = a.others.find((q) => q.idx === o.idx) ?? o;
      // A respawn moves further than anyone can run in one snapshot.
      const jump = Math.hypot(o.x - p.x, o.y - p.y, o.z - p.z) > 3;
      const k = jump ? 1 : f;
      let r = this.remotes.get(o.idx);
      if (!r) {
        r = {
          idx: o.idx, team: 'none', x: o.x, y: o.y, z: o.z, yaw: o.yaw, pitch: o.pitch, crouch: o.crouch, vx: 0, vz: 0, weapon: 'rifle',
          grounded: true, ads: false, reloading: false, using: false, shielded: false, hp: 255, firedAt: -9, frame: 0, stride: 0,
        };
        this.remotes.set(o.idx, r);
      }
      const x = lerp(p.x, o.x, k), z = lerp(p.z, o.z, k);
      if (dt > 0 && !jump) {
        const s = 1 - Math.exp(-dt * 14);
        r.vx = lerp(r.vx, clamp((x - r.x) / dt, -12, 12), s); r.vz = lerp(r.vz, clamp((z - r.z) / dt, -12, 12), s);
      }
      r.x = x; r.y = lerp(p.y, o.y, k); r.z = z;
      r.yaw = lerpAngle(p.yaw, o.yaw, k); r.pitch = lerp(p.pitch, o.pitch, k); r.crouch = lerp(p.crouch, o.crouch, k);
      r.weapon = weaponFromIndex(o.weapon);
      r.grounded = o.grounded; r.ads = o.ads; r.reloading = o.reloading; r.using = o.using; r.shielded = o.shielded; r.hp = o.hp;
      r.team = rosterOf(o.idx)?.team ?? 'none';
      r.frame = this.frame;
      const speed = Math.hypot(r.vx, r.vz);
      if (r.grounded && speed > PLAYER.noisySpeed) {
        r.stride += speed * dt;
        if (r.stride > 2.15) { r.stride = 0; this.footstep(r, false); }
      }
    }
    for (const [idx, r] of this.remotes) if (r.frame !== this.frame) this.remotes.delete(idx);
  }

  /* ---------------- Camera ---------------- */

  private updateCamera(dt: number): void {
    const cam = this.cam, v = this.view, s = this.sim;
    this.shake = Math.max(0, this.shake - dt * 2.6);
    const wobble = this.shake * this.shake * 0.05;
    const sx = Math.sin(this.time * 61) * wobble, sy = Math.sin(this.time * 53 + 1) * wobble;

    if (this.alive) {
      const a = this.acc / TICK_DT;
      const ease = Math.exp(-dt * 14);
      this.err.x *= ease; this.err.y *= ease; this.err.z *= ease;
      this.stepLift *= Math.exp(-dt * 13);
      const crouch = lerp(this.prev.crouch, s.crouch, a);
      const x = lerp(this.prev.x, s.x, a) + this.err.x, z = lerp(this.prev.z, s.z, a) + this.err.z;
      const y = lerp(this.prev.y, s.y, a) + this.err.y + this.stepLift;
      const id = heldWeapon(s), def = WEAPONS[id];
      const ads = lerp(this.prev.ads, s.ads, a), smooth = ads * ads * (3 - 2 * ads);
      const speed = Math.hypot(s.vx, s.vz);

      v.id = id; v.ads = smooth;
      v.draw = s.draw / def.drawTime;
      const total = def.reloadTime + (def.perShell ? 0.25 : 0);
      v.reload = s.reload > 0 ? clamp(1 - (s.reload - this.acc) / total, 0, 1) : -1;
      v.cooldown = Math.max(0, s.cooldown);
      v.speed = lerp(v.speed, s.grounded ? speed : 0, 1 - Math.exp(-dt * 10));
      v.grounded = s.grounded;
      v.bob += v.speed * dt * 1.46;
      v.visible = !(def.ads.scope && smooth > 0.86);

      const dip = Math.max(0, 1 - (this.time - v.landAt) / 0.28);
      const bob = settings().viewBob ? Math.sin(v.bob * 2) * 0.012 * Math.min(1, v.speed / 5) * (1 - smooth * 0.8) : 0;
      cam.x = x; cam.y = y + eyeHeight(crouch) + bob - Math.sin(dip * Math.PI) * 0.05; cam.z = z;
      const punchP = lerp(this.prev.punchPitch, s.punchPitch, a), punchY = lerp(this.prev.punchYaw, s.punchYaw, a);
      cam.yaw = input.yaw + punchY + sx; cam.pitch = clamp(input.pitch + punchP + sy, -1.55, 1.55);
      cam.roll = lerp(cam.roll, 0, 1 - Math.exp(-dt * 8));
      // The setting is horizontal at 16:9; Three.js wants vertical.
      const base = 2 * Math.atan(Math.tan((settings().fov * Math.PI) / 360) / (16 / 9));
      cam.zoom = 1 + (def.ads.zoom - 1) * smooth;
      cam.fov = (2 * Math.atan(Math.tan(base / 2) / cam.zoom) * 180) / Math.PI;
      input.zoom = cam.zoom;
      live.spread = (currentSpread(s) / (base / 2)) * (innerHeight / 2);
    } else {
      v.visible = false; input.zoom = 1; live.spread = 0;
      cam.fov = lerp(cam.fov, 62, 1 - Math.exp(-dt * 5));
      const since = this.time - this.diedAt;
      if (since < 2.2) {
        // Fall to the ground while turning towards whoever did it.
        const d = this.deathView, k = 1 - Math.pow(1 - Math.min(1, since / 0.7), 3);
        cam.x = d.x; cam.z = d.z; cam.y = d.y - k * 1.25 + (k === 1 ? 0 : 0);
        const kr = this.remotes.get(this.killer);
        const yaw = kr ? Math.atan2(-(kr.x - d.x), -(kr.z - d.z)) : d.yaw;
        const pitch = kr ? Math.atan2(kr.y + 1.3 - cam.y, Math.hypot(kr.x - d.x, kr.z - d.z)) : 0.1;
        const turn = clamp((since - 0.35) / 0.8, 0, 1);
        cam.yaw = lerpAngle(d.yaw, yaw, turn * turn * (3 - 2 * turn)); cam.pitch = lerp(d.pitch, pitch, turn); cam.roll = k * 0.35;
        setHud({ spectating: '' });
      } else this.spectateCamera(dt);
    }
    live.yaw = cam.yaw; live.x = cam.x; live.z = cam.z;
  }

  private watchable(): RemoteView[] {
    const team = me()?.team ?? 'none';
    return [...this.remotes.values()].filter((r) => team === 'none' || r.team === team).sort((a, b) => a.idx - b.idx);
  }

  private nextSpectate(): void {
    const list = this.watchable();
    if (!list.length) return;
    this.spectate = list[(list.findIndex((r) => r.idx === this.spectate) + 1) % list.length]!.idx;
  }

  /** Follow a living teammate from behind; otherwise overlook the last position. */
  private spectateCamera(dt: number): void {
    const cam = this.cam;
    if (!this.remotes.has(this.spectate) || !this.watchable().some((r) => r.idx === this.spectate)) { this.spectate = -1; this.nextSpectate(); }
    const r = this.remotes.get(this.spectate);
    cam.roll = lerp(cam.roll, 0, 1 - Math.exp(-dt * 6));
    if (!r) {
      const sp = this.map!.def.spawns[me()?.team === 'defenders' ? 'defenders' : 'attackers'][0]!;
      const d = this.diedAt > 0 ? this.deathView : { x: sp.x, y: 1.6, z: sp.z };
      const up = this.map!.rays.raycast({ x: d.x, y: d.y, z: d.z }, { x: 0, y: 1, z: 0 }, 3)?.t ?? 3;
      cam.x = d.x; cam.z = d.z; cam.y = lerp(cam.y, d.y + Math.max(0, up - 0.3), 1 - Math.exp(-dt * 3));
      cam.yaw = input.yaw; cam.pitch = input.pitch;
      setHud({ spectating: '' });
      return;
    }
    const eye = { x: r.x, y: r.y + eyeHeight(r.crouch) + 0.25, z: r.z };
    const back = viewDir(r.yaw, clamp(r.pitch, -0.5, 0.5));
    const side = { x: Math.cos(r.yaw) * 0.35, z: -Math.sin(r.yaw) * 0.35 };
    const dir = { x: -back.x * 2.4 + side.x, y: -back.y * 2.4 + 0.15, z: -back.z * 2.4 + side.z };
    const len = Math.hypot(dir.x, dir.y, dir.z);
    const n = { x: dir.x / len, y: dir.y / len, z: dir.z / len };
    const room = Math.max(0.2, (this.map!.rays.raycast(eye, n, len)?.t ?? len) - 0.2);
    cam.x = eye.x + n.x * room; cam.y = eye.y + n.y * room; cam.z = eye.z + n.z * room;
    cam.yaw = lerpAngle(cam.yaw, r.yaw, 1 - Math.exp(-dt * 14)); cam.pitch = lerp(cam.pitch, r.pitch, 1 - Math.exp(-dt * 14));
    setHud({ spectating: nameOf(r.idx) });
  }

  /* ---------------- Bomb sounds and HUD ---------------- */

  private updateBombAudio(): void {
    const b = this.bomb;
    if (b.state === BombState.Planted && b.timer > 0 && this.last?.phase === Phase.Planted) {
      if (this.time >= this.beepAt) {
        const left = b.timer / TICK_RATE;
        this.beepAt = this.time + clamp(left / 28, 0.09, 1);
        audio.play('bomb_beep', { at: { x: b.x, y: b.y + 0.2, z: b.z }, near: 7, gain: 0.8, rate: left < 8 ? 1.12 : 1 });
      }
    }
    if (b.actor !== 255 && b.progress > 0 && this.time >= this.keyAt) {
      const planting = b.state === BombState.Carried, r = this.remotes.get(b.actor);
      if (b.actor !== this.myIdx && !r) return;
      this.keyAt = this.time + (planting ? 0.26 : 0.38);
      // From whoever is doing it: defenders are not told where a carried charge is.
      const at = r && { x: r.x, y: r.y + 0.4, z: r.z };
      audio.play(planting ? 'bomb_key' : 'defuse_tick', { ...(at ? { at, near: 3 } : {}), gain: 0.55, rate: 0.9 + Math.floor(Math.random() * 4) * 0.08 });
    }
  }

  private syncHud(): void {
    const l = this.last;
    if (!l) return;
    const s = this.sim, slot = s.slot, k = slot as 0 | 1;
    const seconds = l.timeLeft === 65535 ? -1 : Math.ceil(l.timeLeft / TICK_RATE);
    if (seconds !== this.lastSecond) {
      this.lastSecond = seconds;
      const freeze = l.phase === Phase.Freeze || l.phase === Phase.Countdown;
      if (seconds > 0 && ((freeze && seconds <= 3) || (l.phase === Phase.Live && seconds <= 10))) audio.play('tick', { gain: 0.4 });
    }
    const def = WEAPONS[heldWeapon(s)];
    const act = this.alive ? bombAction(this.map!, me()?.team ?? 'none', this.myIdx, s, this.bomb, l.phase) : null;
    setHud({
      alive: this.alive, shielded: l.self?.shielded ?? false,
      hp: l.self?.hp ?? 0, armor: l.self?.armor ?? 0,
      slot, primary: s.primary,
      mag: slot < 2 ? s.mag[k] : -1, reserve: slot < 2 ? s.reserve[k] : -1,
      reload: s.reload > 0 ? Math.round((1 - s.reload / def.reloadTime) * 50) / 50 : 0,
      phase: l.phase, seconds, bomb: this.bomb.state,
      carrying: this.bomb.state === BombState.Carried && this.bomb.carrier === this.myIdx,
      action: act, progress: Math.round(this.bomb.progress * 100) / 100, actor: this.bomb.actor,
      area: this.alive ? areaAt(this.map!.def, s.x, s.y, s.z) : '',
      respawn: Math.ceil((l.self?.respawn ?? 0) / TICK_RATE),
      scoped: this.alive && def.ads.scope && this.view.ads > 0.86,
    });
  }
}

export const game = new Game();
