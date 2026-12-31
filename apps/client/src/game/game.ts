import {
  ABILITIES, AIRSTRIKE, areaAt, ARMOR_MAX, BombState, bombAction, Btn, clamp, CMDS_PER_PACKET, copySim, CRATE, createSim, currentSpread,
  decodeSnapshot, encodeCmds, eyeHeight, HEALTH_MAX, heldWeapon, INTERP_TICKS, interactionAt, inZone, isAbility, isTeamMode, lerp, lerpAngle, loadMap,
  MAX_CMDS_PER_PACKET, NADE_ORDER, pelletDirs, Phase, phaseAllows, PLAYER, PLAYER_COLORS, POWERS, rayPlayer, stepPlayer, STREAK_KILLS, THROW,
  TICK_DT, TICK_RATE, viewDir, weaponFromIndex, WEAPONS,
  type AbilityId, type BombSnap, type Cmd, type GameEvent, type GameMode, type LoadedMap, type MapBox, type MapId, type NadeId, type PlayerSim,
  type PowerId, type Role, type SelfSnap, type Shot, type Snapshot, type StepEvents, type Team, type Vec3, type WeaponId, type WorldItems, type ZoneSnap,
} from '@strike/shared';
import { audio, type PlayOpts } from '../audio/engine.ts';
import { app, me, nameOf, rosterOf } from '../state/app.ts';
import { HUD_INITIAL, live, setHud, useHud, type Banner, type FeedItem, type HudState, type InteractPrompt, type Target } from '../state/hud.ts';
import { settings } from '../state/settings.ts';
import { clouded, fogAt } from './clouds.ts';
import { Grenades } from './grenades.ts';
import { input } from './input.ts';
import { gunPrompt, hints, key, matchStart, ROLE_NAME, ROLE_TONE, ROLE_WAS, roleReveal, roundEnd, roundStart, sideOf } from './words.ts';

/** Another player as drawn this frame. */
export interface RemoteView {
  idx: number;
  team: Team;
  x: number; y: number; z: number;
  yaw: number; pitch: number; crouch: number;
  vx: number; vz: number;
  weapon: WeaponId;
  grounded: boolean; ads: boolean; reloading: boolean; using: boolean; shielded: boolean;
  sprinting: boolean; cloaked: boolean;
  /** Game time until which this player shows through walls. */
  revealedUntil: number;
  hp: number;
  /** Game time of the last shot, for the animation. `heardAt` leaves out suppressed weapons: only that one may show on the radar. */
  firedAt: number;
  heardAt?: number;
  /** Frame counter value when last present in a snapshot. */
  frame: number;
  stride: number;
}

export interface Corpse {
  id: number; team: Team; weapon: WeaponId;
  /** Whose body it is, so it wears the right colour in Impostor mode. */
  owner: number;
  /** Stays until the round ends instead of sinking away. */
  keep: boolean;
  /** Already identified by somebody (Impostor mode). */
  found: boolean;
  x: number; y: number; z: number; yaw: number;
  dx: number; dz: number; at: number;
}

/** A grenade in the air or rolling, as drawn this frame. */
export interface NadeView { id: number; kind: NadeId; owner: number; x: number; y: number; z: number; /** Distance rolled, for spin. */ spin: number }
/** Ground markers for an airstrike on its way. */
export interface StrikeView { x: number; y: number; z: number; /** Direction of the line of bombs. */ yaw: number; /** Game time the first bomb lands. */ at: number }

/** Things the renderer reacts to. Drained once per frame. In a `blast`, size 1 is a frag grenade. */
export type Fx =
  | { t: 'tracer'; from: Vec3 | null; to: Vec3; shooter: number }
  | { t: 'impact'; at: Vec3; n: Vec3; mat: string }
  | { t: 'blood'; at: Vec3 }
  | { t: 'flash'; at: Vec3 | null; shooter: number; weapon: WeaponId }
  | { t: 'casing'; at: Vec3; yaw: number; weapon: WeaponId }
  | { t: 'explosion'; at: Vec3 }
  /** A frag grenade or one airstrike bomb: smaller than the charge. */
  | { t: 'blast'; at: Vec3; size: number }
  | { t: 'flashbang'; at: Vec3 }
  /** A short burst of light in the colour of an ability or power, around a player or a place. */
  | { t: 'burst'; at: Vec3; color: string }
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
  /** 0-1: weapon lowered for sprinting. */
  sprint: number;
  /** 0-1 through the throwing motion, or -1. The grenade leaves the hand at 1 - THROW.release / THROW.seconds. */
  throwing: number;
  nade: NadeId;
}

/** Metres at which a name can be read under the crosshair, before magnification. */
const NAME_RANGE = 45;
/** Colours the HUD uses for each side. */
const TEAM_COLOR: Record<Team, string> = { attackers: '#e9b44c', defenders: '#62b1d8', none: '#ebe8dc' };
/** The middle of a player standing at a point: where their sounds and lights come from. */
const chest = (p: Vec3): Vec3 => ({ x: p.x, y: p.y + 0.9, z: p.z });
const noItems = (): WorldItems => ({ guns: [], crates: [], clouds: [], bodies: [] });

/** How much a shot shakes the view, where it differs from the usual 0.03. */
const JOLT: Partial<Record<WeaponId, number>> = { sniper: 0.16, shotgun: 0.16, revolver: 0.09, dmr: 0.08, knife: 0 };
/** Metres between footsteps. */
const STRIDE = 2.15;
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
  /** Out of breath on the last tick. */
  private puffed = false;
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

  /* Things in the world, for the renderer, the radar and the prompts. */
  items: WorldItems = noItems();
  /** The first list after joining describes old news: no sounds for what is in it. */
  private seenItems = false;
  private readonly grenades = new Grenades();
  readonly nades: ReadonlyMap<number, NadeView> = this.grenades.views;
  readonly strikes: StrikeView[] = [];
  /** Crates whose landing has been played, and when fires next crackle. */
  private readonly landed = new Set<number>();
  private burnAt = 0;
  private zoneTickAt = 0;
  /** Hotspot: the active zone, or null in other modes. */
  zone: ZoneSnap | null = null;
  /** Best estimate of the server's current tick, for things that begin or end at a given tick. */
  get serverTick(): number { return this.clock === null ? this.last?.tick ?? 0 : performance.now() * (TICK_RATE / 1000) + this.clock; }

  /* Abilities, powers and roles */
  /** Game time until which each player shows through walls, and carries an Aegis shield as far as we know. */
  private readonly shown = new Map<number, number>();
  private readonly aegis = new Map<number, number>();
  /** Used here but not confirmed by the server yet, so its announcement is not played a second time. */
  private ahead: { what: AbilityId | PowerId; at: number }[] = [];
  /** The last flashbang that caught us. */
  private blind = { at: -99, amount: 0, seconds: 1 };
  /** Impostor: the role dealt this round and the fellow impostors, as announced. After a reconnect the roster has them. */
  private role: Role | null = null;
  private mates: number[] = [];
  private hintAt = 0;
  private hint = 0;

  /* Camera */
  /** 1 at the start of a dash or blink, fading: the view widens for a moment. */
  private rush = 0;
  readonly cam = { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 74, zoom: 1 };
  readonly view: ViewWeapon = {
    id: 'rifle', ads: 0, draw: 0, reload: -1, shotAt: -9, shotHeavy: false, cooldown: 0, speed: 0, grounded: true, bob: 0, landAt: -9, visible: false,
    sprint: 0, throwing: -1, nade: 'frag',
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
    this.items = noItems(); this.seenItems = false; this.landed.clear(); this.zone = null;
    this.role = null; this.mates = []; this.aegis.clear(); this.hint = 0; this.hintAt = this.time + 6;
    this.clearAction();
    live.hurt.length = 0; live.flash = live.fogged = 0;
  }

  /** Everything under way that ends with a round. What lies on the ground is the server's to clear. */
  private clearAction(): void {
    this.grenades.clear(); this.strikes.length = 0; this.shown.clear(); this.ahead = []; this.blind.at = -99;
  }

  private get mode(): GameMode { return app().room?.mode ?? 'bomb'; }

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
    const was = this.last?.self;
    this.last = s;
    this.bomb = s.bomb;
    this.zone = s.zone;
    this.trackResult(s.phase);
    if (s.self) {
      this.reconcile(s);
      if (was) this.trackSelf(was, s.self);
    }
  }

  /** Changes to ourselves that only the server decides, and that deserve a sound. */
  private trackSelf(was: SelfSnap, now: SelfSnap): void {
    if (was.sim.boost < STREAK_KILLS && now.sim.boost >= STREAK_KILLS) {
      audio.play('boost_ready', { gain: 0.7, delay: 0.2 });
      this.note(`${ABILITIES[now.sim.ability].name} is ready. Press ${key('ability')}`, 5);
    }
    if (was.overshield > 0 && now.overshield === 0 && now.alive && this.aegisLeft(this.myIdx) > 0.4) audio.play('shield_break', { gain: 0.7 });
  }

  private aegisLeft(idx: number): number { return Math.max(0, (this.aegis.get(idx) ?? 0) - this.time); }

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
      const { scoreAttackers: a, scoreDefenders: d } = room;
      const points = room.mode === 'impostor';
      const top = room.players.filter((p) => p.deployed).sort((p, q) => (points ? q.score - p.score : 0) || q.kills - p.kills || p.deaths - q.deaths)[0];
      useHud.setState({
        result: isTeamMode(room.mode) ? { winner: a > d ? 'attackers' : d > a ? 'defenders' : 'none', winnerIdx: 255 } : { winner: 'none', winnerIdx: top?.idx ?? 255 },
      });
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
      this.stepLift = 0; this.reloadBy = -1; this.rush = 0;
      this.ahead = []; this.blind.at = -99;
      this.grenades.dropUnknown();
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
    const allow = phaseAllows(s.phase, this.mode);
    for (const c of this.pending) {
      stepPlayer(this.map!.move, fixed, c, { ...allow, busy: this.busy(c.buttons, fixed) }, this.myIdx);
    }
    const dx = this.sim.x - fixed.x, dy = this.sim.y - fixed.y, dz = this.sim.z - fixed.z;
    if (Math.hypot(dx, dy, dz) < 2.5) {
      // Hide small corrections by easing the camera into them.
      this.err.x += dx; this.err.y += dy; this.err.z += dz;
      this.prev.x -= dx; this.prev.y -= dy; this.prev.z -= dz;
    } else { this.err = { x: 0, y: 0, z: 0 }; this.prev = copySim(fixed); }
    // Guns change hands on the server only: a new one in ours arrives with the correction.
    if (heldWeapon(fixed) !== heldWeapon(this.sim)) { this.reloadBy = -1; audio.play('draw', { gain: 0.5 }); }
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
        if (r) { r.firedAt = this.time; if (!WEAPONS[e.w].silent) r.heardAt = this.time; }
        const eye = { x: e.o[0], y: e.o[1], z: e.o[2] };
        this.shotEffects({ weapon: e.w, heavy: e.h, seed: e.s, yaw: e.y, pitch: e.x, spread: e.sp, eye }, e.p);
        break;
      }
      case 'reload': {
        const r = this.remotes.get(e.p);
        if (r) this.play3d('mag_out', chest(r), { gain: 0.5, near: 2 });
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
        this.corpses.length = 0; this.clearAction();
        this.role = null; this.mates = [];
        useHud.setState({ feed: [], result: null });
        this.banner('Match start', matchStart(this.mode, this.map?.def.hotspots[0]?.name ?? ''), 'neutral');
        audio.play('round_start', { gain: 0.8 });
        break;
      case 'roundStart': {
        this.corpses.length = 0; this.clearAction();
        this.role = null; this.mates = [];
        useHud.setState({ result: null, death: null });
        const team = me()?.team ?? 'none', { title, sub } = roundStart(this.mode, e.round, e.swapped, team);
        this.banner(title, sub, team);
        audio.play('round_start', { gain: 0.75 });
        break;
      }
      // In Impostor mode the round goes live as roles are dealt, which has a sound of its own.
      case 'roundLive': if (this.mode !== 'impostor') audio.play('round_live', { gain: 0.6 }); break;
      case 'roundEnd': {
        const secret = this.mode === 'impostor', { role } = this.standing();
        const impostors = (app().room?.players ?? []).filter((p) => p.role === 'impostor').map((p) => p.name);
        const won = secret ? role !== null && sideOf(role) === e.winner : me()?.team === e.winner;
        const { title, sub } = roundEnd(e.winner, e.reason, impostors);
        this.banner(title, sub, e.winner === 'innocents' || e.winner === 'impostors' ? (role === null ? 'neutral' : won ? 'good' : 'bad') : e.winner);
        audio.play(won ? 'round_win' : 'round_lose', { gain: 0.8, delay: 0.25 });
        break;
      }
      case 'role': {
        this.role = e.role; this.mates = e.mates;
        const { title, sub } = roleReveal(e.role, e.mates.map(nameOf));
        this.banner(title, sub, ROLE_TONE[e.role], 5);
        audio.play(`role_${e.role}`, { gain: 0.85 });
        break;
      }
      case 'bodyFound': {
        for (const c of this.corpses) if (c.keep && c.owner === e.victim) c.found = true;
        const who = nameOf(e.victim);
        // Now it is public that this player is dead, though not by whose hand.
        this.feed({ killer: '', killerTeam: 'none', assist: '', victim: who, victimTeam: 'none', weapon: 'unknown', head: false, mine: e.victim === this.myIdx });
        this.banner(`${e.by === this.myIdx ? 'You' : nameOf(e.by)} found ${who}`, `${who} was ${ROLE_WAS[e.role]}`, ROLE_TONE[e.role]);
        if (e.clue) this.note(e.clue, 8);
        audio.play('body_found', { gain: 0.75 });
        break;
      }
      case 'zone': {
        const z = this.map?.def.hotspots[e.i];
        if (z) this.banner(z.name, 'This is the active zone. Hold it alone to score', 'neutral');
        audio.play('zone_move', { gain: 0.7 });
        break;
      }
      case 'matchEnd':
        useHud.setState({ result: { winner: e.winner, winnerIdx: e.winnerIdx }, banner: null });
        audio.play('match_end', { gain: 0.85 });
        break;
      case 'bombPicked': if (e.p === this.myIdx) { this.banner('You have the charge', `Hold ${key('use')} inside a bombsite`, 'attackers'); audio.play('mag_in', { gain: 0.6 }); } break;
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
      case 'world': this.onItems(e.items); break;
      case 'nade':
        if (!this.map) break;
        // Our own was heard and seen when it left the hand.
        if (!this.grenades.announce(e, this.map.move, this.serverTick, e.p === this.myIdx)) this.play3d('nade_throw', { x: e.o[0], y: e.o[1], z: e.o[2] }, { gain: 0.8, near: 3 });
        break;
      case 'boom': {
        const at = { x: e.at[0], y: e.at[1], z: e.at[2] };
        this.grenades.remove(e.id);
        if (e.n === 'frag') this.blast(at, 1);
        else if (e.n === 'flash') { this.fx.push({ t: 'flashbang', at }); this.play3d('flashbang', at, { gain: 1.2, near: 12 }); }
        else this.play3d('smoke_pop', at, { gain: 0.9, near: 6 });
        break;
      }
      case 'flashed':
        // A second one never brings the sight back sooner.
        this.blind = { at: this.time, amount: Math.max(e.amount, live.flash), seconds: Math.max(0.1, e.seconds, this.blind.at + this.blind.seconds - this.time) };
        if (e.amount > 0.25) { audio.play('flash_ring', { gain: 0.6 * e.amount }); audio.deafen?.(e.seconds); }
        break;
      case 'ability': this.onCast(e.a, e.p, e.at, e.yaw); break;
      case 'power': this.onCast(e.w, e.p, e.at); break;
      case 'blast': this.blast({ x: e.at[0], y: e.at[1], z: e.at[2] }, 1.3); break;
      case 'reveal': {
        const until = this.time + (e.until - this.serverTick) / TICK_RATE;
        for (const idx of e.who) this.shown.set(idx, Math.max(until, this.shown.get(idx) ?? 0));
        if (!e.who.length) this.note('No enemies in range');
        break;
      }
      case 'crateDrop': {
        const at = { x: e.at[0], y: e.at[1] + CRATE.fallHeight, z: e.at[2] }, area = this.map ? areaAt(this.map.def, e.at[0], e.at[1], e.at[2]) : '';
        this.play3d('crate_incoming', at, { gain: 1.1, near: 35 });
        this.note(`A supply crate is coming down${area && `: ${area}`}`);
        break;
      }
      case 'crateOpened': {
        const at = this.whereIs(e.p), def = POWERS[e.power], mine = e.p === this.myIdx;
        if (at) { this.play3d('crate_open', at, { gain: 0.9, near: 5 }); this.fx.push({ t: 'burst', at: chest(at), color: def.color }); }
        if (mine) this.note(`${def.name}: ${def.blurb} Press ${key('power')}`, 5);
        break;
      }
      case 'gunTaken': {
        const at = this.whereIs(e.p);
        if (e.p === this.myIdx) audio.play('pickup', { gain: 0.6 }); else if (at) this.play3d('pickup', chest(at), { gain: 0.7, near: 2.5 });
        break;
      }
      case 'notice': this.note(e.text); break;
    }
  }

  /** Where a player is right now as far as we can see, or null. */
  private whereIs(idx: number): Vec3 | null { return idx === this.myIdx ? (this.alive ? this.sim : null) : this.remotes.get(idx) ?? null; }

  /* ---------------- Abilities, grenades and things on the ground ---------------- */

  /** Our own ability or power, the moment the key is pressed. */
  private predictCast(ev: StepEvents): void {
    if (ev.ability) { this.ahead.push({ what: ev.ability, at: this.time }); this.cast(ev.ability, this.myIdx, null); }
    if (!ev.power) return;
    const self = this.last?.self;
    // The server hands this one back, so it must not look as if it had worked.
    if (ev.power === 'mend' && self && self.hp >= HEALTH_MAX && self.armor >= ARMOR_MAX) { this.note('Your health and armor are already full'); return; }
    this.ahead.push({ what: ev.power, at: this.time });
    this.cast(ev.power, this.myIdx, null);
  }

  /** The server says somebody used an ability or a power. */
  private onCast(what: AbilityId | PowerId, by: number, spot?: [number, number, number], yaw = 0): void {
    const at = spot ? { x: spot[0], y: spot[1], z: spot[2] } : null, own = by === this.myIdx;
    this.ahead = this.ahead.filter((a) => this.time - a.at < 3);
    const seen = own ? this.ahead.findIndex((a) => a.what === what) : -1;
    if (seen >= 0) this.ahead.splice(seen, 1); else this.cast(what, by, at);
    if (what === 'aegis') this.aegis.set(by, this.time + ABILITIES.aegis.seconds);
    if (!at) return;
    if (what !== 'airstrike') { if (seen >= 0) this.burst(what, at); return; }
    this.strikes.push({ ...at, yaw, at: this.time + AIRSTRIKE.delay });
    this.play3d('jet', { x: at.x, y: at.y + 45, z: at.z }, { gain: 1.2, near: 60, delay: 0.6 });
    const reach = AIRSTRIKE.radius + (AIRSTRIKE.spacing * (AIRSTRIKE.bombs - 1)) / 2;
    if (this.alive && Math.hypot(at.x - this.sim.x, at.z - this.sim.z) < reach + 4) this.note('Airstrike coming in. Get under a roof');
  }

  private burst(what: AbilityId | PowerId, at: Vec3): void {
    this.fx.push({ t: 'burst', at: chest(at), color: (isAbility(what) ? ABILITIES[what] : POWERS[what]).color });
  }

  /** Sound and light of an ability or power, around its user or at the place it was aimed at. */
  private cast(what: AbilityId | PowerId, by: number, spot: Vec3 | null): void {
    const name = `${isAbility(what) ? 'ability' : 'power'}_${what}`, user = this.whereIs(by);
    // An airstrike is called in by radio: its target only gets the bombs.
    const at = what === 'airstrike' ? user : spot ?? user;
    if (by === this.myIdx) audio.play(name, { gain: 0.7 }); else if (at) this.play3d(name, chest(at), { gain: 1.1, near: 6 });
    if (at) this.burst(what, at);
  }

  /** A frag grenade or one bomb of an airstrike. */
  private blast(at: Vec3, size: number): void {
    this.fx.push({ t: 'blast', at, size });
    const d = Math.hypot(at.x - this.cam.x, at.y - this.cam.y, at.z - this.cam.z);
    this.shake = Math.max(this.shake, clamp((1.1 - d / 24) * size, 0, 1.2));
    this.play3d('frag', { x: at.x, y: at.y + 0.3, z: at.z }, { gain: 1.4, near: 13 * size, rate: (size > 1 ? 0.78 : 0.95) + Math.random() * 0.1 });
  }

  private onItems(items: WorldItems): void {
    const had = this.items, first = !this.seenItems;
    this.items = items; this.seenItems = true;
    if (!first) {
      for (const g of items.guns) if (!had.guns.some((o) => o.id === g.id)) this.play3d('drop_gun', g, { gain: 0.7, near: 3 });
      for (const c of items.clouds) if (c.kind === 'fire' && !had.clouds.some((o) => o.id === c.id)) this.play3d('fire_ignite', c, { gain: 1, near: 7 });
    }
    // Bodies stay for as long as the server keeps them, also for someone who has just reconnected.
    for (const c of this.corpses.filter((k) => k.keep && !items.bodies.some((b) => b.victim === k.owner))) this.corpses.splice(this.corpses.indexOf(c), 1);
    for (const b of items.bodies) {
      const c = this.corpses.find((k) => k.keep && k.owner === b.victim);
      if (c) c.found = b.found;
      else this.layCorpse({ owner: b.victim, keep: true, found: b.found, x: b.x, y: b.y, z: b.z, yaw: b.yaw, dx: 0, dz: 0, at: first ? this.time - 99 : this.time });
    }
  }

  private onKill(e: Extract<GameEvent, { k: 'kill' }>): void {
    if (!e.secret) {
      this.feed({
        killer: e.killer === 255 ? '' : nameOf(e.killer), killerTeam: rosterOf(e.killer)?.team ?? 'none',
        assist: e.assist === 255 ? '' : nameOf(e.assist),
        victim: nameOf(e.victim), victimTeam: rosterOf(e.victim)?.team ?? 'none',
        weapon: e.w, head: e.head, mine: e.killer === this.myIdx || e.victim === this.myIdx,
      });
    }
    this.shown.delete(e.victim); this.aegis.delete(e.victim);

    if (e.victim === this.myIdx) {
      this.alive = false;
      this.killer = e.killer;
      this.diedAt = this.time;
      this.deathView = { x: this.cam.x, y: this.cam.y, z: this.cam.z, yaw: input.yaw, pitch: input.pitch };
      setHud({
        death: { by: e.killer === 255 ? '' : nameOf(e.killer), team: rosterOf(e.killer)?.team ?? 'none', weapon: e.w, head: e.head, hp: 0 },
        scoped: false,
      });
      this.grenades.dropUnknown();
      this.addCorpse(this.myIdx, this.sim, input.yaw, e.dx, e.dz);
    } else {
      const r = this.remotes.get(e.victim);
      if (r) {
        this.addCorpse(e.victim, r, r.yaw, e.dx, e.dz);
        this.remotes.delete(e.victim);
      }
      this.fell.set(e.victim, this.last?.tick ?? 0);
    }
  }

  private feed(line: Omit<FeedItem, 'id'>): void {
    const item: FeedItem = { id: ++this.ids, ...line };
    useHud.setState((s) => ({ feed: [...s.feed.slice(-5), item] }));
    setTimeout(() => useHud.setState((s) => ({ feed: s.feed.filter((f) => f.id !== item.id) })), 6000);
  }

  private addCorpse(owner: number, { x, y, z }: Vec3, yaw: number, dx: number, dz: number): void {
    // Bodies killed in mid-air come to rest on whatever is below.
    const down = this.map?.rays.raycast({ x, y: y + 0.5, z }, { x: 0, y: -1, z: 0 }, 30);
    // In an Impostor round a body is evidence. The list of things in the world may have brought it already.
    const keep = this.mode === 'impostor' && (this.last?.phase ?? Phase.Warmup) >= Phase.Freeze;
    if (keep) for (const c of this.corpses.filter((k) => k.keep && k.owner === owner)) this.corpses.splice(this.corpses.indexOf(c), 1);
    this.layCorpse({ owner, keep, found: false, x, y: down ? y + 0.5 - down.t : y, z, yaw, dx, dz, at: this.time });
  }

  /** The gun a player held is an item of its own on the floor, so no body keeps one. */
  private layCorpse(c: Omit<Corpse, 'id' | 'team' | 'weapon'>): void {
    this.corpses.push({ id: ++this.ids, team: rosterOf(c.owner)?.team ?? 'none', weapon: 'knife', ...c });
    if (this.corpses.length > 10) this.corpses.splice(Math.max(0, this.corpses.findIndex((k) => !k.keep)), 1);
  }

  /** A short line under the crosshair. */
  private note(text: string, seconds = 3.5): void {
    setHud({ notice: text });
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => setHud({ notice: '' }), seconds * 1000);
  }

  private banner(title: string, sub: string, tone: Banner['tone'], seconds = 3.4): void {
    const b: Banner = { id: ++this.ids, title, sub, tone };
    useHud.setState({ banner: b });
    setTimeout(() => { if (useHud.getState().banner?.id === b.id) useHud.setState({ banner: null }); }, seconds * 1000);
  }

  /** Our part in this Impostor round: null outside it, or while roles have not been dealt. */
  private standing(): { role: Role | null; mates: string[] } {
    const phase = this.last?.phase ?? Phase.Warmup;
    if (this.mode !== 'impostor' || (phase !== Phase.Live && phase !== Phase.RoundEnd)) return { role: null, mates: [] };
    const role = this.role ?? me()?.role ?? null;
    if (role !== 'impostor') return { role, mates: [] };
    const known = this.role ? this.mates : (app().room?.players ?? []).filter((p) => p.role === 'impostor' && p.idx !== this.myIdx).map((p) => p.idx);
    return { role, mates: known.map(nameOf) };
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

    this.grenades.update(dt, this.map.move, (at, speed) => this.play3d('nade_bounce', at, { gain: clamp(speed / 11, 0.15, 1), near: 3.5, rate: 0.92 + Math.random() * 0.16 }));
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
    this.updateWorld();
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
    const ev = stepPlayer(this.map!.move, s, c, { ...phaseAllows(this.last?.phase ?? Phase.Warmup, this.mode), busy: this.busy(c.buttons, s) }, this.myIdx);

    // Stairs move the body in steps; let the camera glide over them.
    if (was && s.grounded && Math.abs(s.y - y) > 0.02) this.stepLift = clamp(this.stepLift + y - s.y, -0.6, 0.6);
    if (ev.shot) this.localShot(ev.shot);
    if (ev.dryFire) audio.play('dry', { gain: 0.6 });
    if (ev.reloadStarted || ev.switched || ev.throwStarted) this.reloadBy = -1;
    // Each sound waits for its moment, so a reload that is cut short falls silent.
    const gun = WEAPONS[heldWeapon(s)];
    if (ev.reloadStarted) this.cue = gun.perShell ? RELOAD_CUES.length : 0;
    if (s.reload > 0) {
      const done = 1 - s.reload / gun.reloadTime;
      for (let c = RELOAD_CUES[this.cue]; c && done >= c.at; c = RELOAD_CUES[++this.cue]) audio.play(c.name, { gain: c.gain });
    } else this.cue = RELOAD_CUES.length;
    if (ev.shellLoaded) audio.play('shell', { gain: 0.6, rate: 0.95 + Math.random() * 0.1 });
    if (ev.switched) audio.play('draw', { gain: 0.5 });
    if (ev.nadeSwitched) audio.play('draw', { gain: 0.25, rate: 1.35 });
    if (ev.throwStarted) audio.play('nade_pin', { gain: 0.55 });
    if (ev.threw && this.grenades.predict(this.myIdx, ev.threw, c.yaw, c.pitch)) audio.play('nade_throw', { gain: 0.5 });
    if (ev.ability || ev.power) this.predictCast(ev);
    if (ev.ability === 'blink') this.burst('blink', this.prev);
    if (ev.ability === 'blink' || ev.power === 'dash') this.rush = 1;
    if (s.winded && !this.puffed) audio.play('sprint_breath', { gain: 0.6 });
    this.puffed = s.winded;
    if (ev.landed > 3) {
      this.view.landAt = this.time;
      audio.play('land', { gain: clamp(ev.landed / 14, 0.15, 0.7) });
      if (ev.landed > 6) this.fx.push({ t: 'dust', at: { x: s.x, y: s.y, z: s.z } });
    }
    const speed = Math.hypot(s.vx, s.vz);
    if (s.grounded && speed > PLAYER.noisySpeed) {
      this.stride += speed * TICK_DT;
      if (this.stride > STRIDE) { this.stride = 0; if (!this.last?.self?.cloak) this.footstep(s, true, s.sprint > 0.5); }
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

  /** Sprinting covers the ground faster, so steps come quicker by themselves; they also carry further. */
  private footstep(p: Vec3, own: boolean, sprinting: boolean): void {
    const name = `step_${this.surface(p)}${Math.floor(Math.random() * 3)}`;
    const rate = 0.93 + Math.random() * 0.14;
    if (own) audio.play(name, { gain: sprinting ? 0.3 : 0.22, rate });
    else this.play3d(name, chest(p), { gain: sprinting ? 1.6 : 1.1, rate, near: sprinting ? 4.8 : 3.2 });
  }

  /** A sound at a point, dulled by whatever solid is in the way. */
  private play3d(name: string, { x, y, z }: Vec3, o: PlayOpts = {}): void {
    // Just above it: something lying on the floor must not be muffled by the floor.
    const at = { x, y: y + 0.1, z };
    audio.play(name, { ...o, at, muffled: !this.map!.rays.clear(this.cam, at) });
  }

  /* ---------------- Shooting: immediate local feedback ---------------- */

  private localShot(shot: Shot): void {
    this.view.shotAt = this.time;
    this.view.shotHeavy = shot.heavy;
    this.shake = Math.min(1, this.shake + (JOLT[shot.weapon] ?? 0.03));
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
    const rate = 0.97 + Math.random() * 0.06, silent = WEAPONS[w].silent;
    if (own) audio.play(`fire_${w}`, { gain: silent ? 0.45 : 0.62, rate });
    else audio.play(`fire_${w}`, { gain: silent ? 0.8 : 1.35, rate, at: shot.eye, near: silent ? 2.5 : 9, muffled: !this.map!.rays.clear(this.cam, shot.eye) });
    if (own && w === 'shotgun') audio.play('pump', { gain: 0.6, delay: 0.3 });
    if (own && w === 'sniper') audio.play('bolt', { gain: 0.7, delay: 0.5 });

    if (!silent) this.fx.push({ t: 'flash', at: own ? null : shot.eye, shooter, weapon: w });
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
          grounded: true, ads: false, reloading: false, using: false, shielded: false, sprinting: false, cloaked: false, revealedUntil: -9,
          hp: 255, firedAt: -9, heardAt: -9, frame: 0, stride: 0,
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
      if (r.shielded && !o.shielded && this.aegisLeft(o.idx) > 0.4) { this.aegis.delete(o.idx); this.play3d('shield_break', chest(r), { gain: 0.9, near: 5 }); }
      r.grounded = o.grounded; r.ads = o.ads; r.reloading = o.reloading; r.using = o.using; r.shielded = o.shielded; r.hp = o.hp;
      r.sprinting = o.sprinting; r.cloaked = o.cloaked;
      r.revealedUntil = this.shown.get(o.idx) ?? -9;
      r.team = rosterOf(o.idx)?.team ?? 'none';
      r.frame = this.frame;
      const speed = Math.hypot(r.vx, r.vz);
      if (r.grounded && speed > PLAYER.noisySpeed) {
        r.stride += speed * dt;
        if (r.stride > STRIDE) { r.stride = 0; if (!r.cloaked) this.footstep(r, false, r.sprinting); }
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
      const speed = Math.hypot(s.vx, s.vz), run = lerp(this.prev.sprint, s.sprint, a);
      if (s.dash === 0) this.rush *= Math.exp(-dt * 7);

      v.id = id; v.ads = smooth; v.sprint = run;
      v.nade = NADE_ORDER[s.nade]!;
      v.throwing = s.throwT > 0 ? clamp(1 - (s.throwT - this.acc) / THROW.seconds, 0, 1) : -1;
      v.draw = s.draw / def.drawTime;
      const total = def.reloadTime + (def.perShell ? 0.25 : 0);
      v.reload = s.reload > 0 ? clamp(1 - (s.reload - this.acc) / total, 0, 1) : -1;
      v.cooldown = Math.max(0, s.cooldown);
      v.speed = lerp(v.speed, s.grounded ? speed : 0, 1 - Math.exp(-dt * 10));
      v.grounded = s.grounded;
      v.bob += v.speed * dt * 1.46;
      v.visible = !(def.ads.scope && smooth > 0.86);

      const dip = Math.max(0, 1 - (this.time - v.landAt) / 0.28);
      const swing = settings().viewBob ? Math.min(1, v.speed / 5) * (1 - smooth * 0.8) : 0;
      const bob = Math.sin(v.bob * 2) * swing * (0.012 + 0.016 * run);
      cam.x = x; cam.y = y + eyeHeight(crouch) + bob - Math.sin(dip * Math.PI) * 0.05; cam.z = z;
      const punchP = lerp(this.prev.punchPitch, s.punchPitch, a), punchY = lerp(this.prev.punchYaw, s.punchYaw, a);
      cam.yaw = input.yaw + punchY + sx; cam.pitch = clamp(input.pitch + punchP + sy, -1.55, 1.55);
      cam.roll = lerp(cam.roll, Math.sin(v.bob) * swing * run * 0.009, 1 - Math.exp(-dt * 8));
      // The setting is horizontal at 16:9; Three.js wants vertical.
      const base = 2 * Math.atan(Math.tan((settings().fov * Math.PI) / 360) / (16 / 9));
      cam.zoom = 1 + (def.ads.zoom - 1) * smooth;
      cam.fov = (2 * Math.atan((Math.tan(base / 2) * (1 + 0.06 * run + 0.1 * this.rush)) / cam.zoom) * 180) / Math.PI;
      input.zoom = cam.zoom;
      live.spread = (currentSpread(s) / (base / 2)) * (innerHeight / 2);
    } else {
      v.visible = false; v.throwing = -1; v.sprint = 0; input.zoom = 1; live.spread = 0;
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

  /** What happens by the clock alone: crates touching down, fires burning, a zone being held, sight coming back. */
  private updateWorld(): void {
    const tick = this.serverTick, { crates, clouds } = this.items;
    for (const c of crates) {
      if (tick < c.land || this.landed.has(c.id)) continue;
      this.landed.add(c.id);
      // Already on the ground when we got here.
      if (tick - c.land > TICK_RATE) continue;
      this.play3d('crate_land', c, { gain: 1.2, near: 10 });
      this.fx.push({ t: 'dust', at: { x: c.x, y: c.y, z: c.z } });
    }
    if (this.time >= this.burnAt) {
      this.burnAt = this.time + 0.9;
      for (const c of clouds) if (c.kind === 'fire' && tick < c.until) this.play3d('fire_burn', c, { gain: 0.8, near: 5 });
    }
    while (this.strikes.length && this.time > this.strikes[0]!.at + AIRSTRIKE.bombs * AIRSTRIKE.every + 0.5) this.strikes.shift();

    const mine = me()?.team ?? 'none', scoring = this.last?.phase === Phase.Live && mine !== 'none' && this.zone?.holder === mine;
    if (!scoring) this.zoneTickAt = this.time + 0.5;
    else if (this.time >= this.zoneTickAt) { this.zoneTickAt = this.time + 1; audio.play('zone_tick', { gain: 0.35 }); }

    // Blinded: white for the first part, then the picture seeps back in.
    const k = (this.time - this.blind.at) / this.blind.seconds;
    live.flash = k >= 1 ? 0 : this.blind.amount * (k < 0.35 ? 1 : ((1 - k) / 0.65) ** 1.4);
    const fog = fogAt(clouds, this.cam, tick, this.map!.rays);
    live.fogged = fog.amount;
    if (fog.amount > 0) live.fogColor = fog.color;

    if (this.alive && this.last && this.last.phase <= Phase.Countdown && this.time >= this.hintAt) {
      const list = hints(this.mode, this.sim);
      this.hintAt = this.time + 11;
      if (!useHud.getState().notice) this.note(list[this.hint++ % list.length]!, 6);
    }
  }

  /** What the Use key would do, unless it would plant or defuse. */
  private prompt(): InteractPrompt | null {
    const hit = interactionAt(this.map!.rays, this.sim, this.items, this.serverTick);
    if (!hit) return null;
    if (hit.kind === 'crate') return { kind: 'crate', label: 'open the supply crate' };
    if (hit.kind === 'body') {
      // Once the round is over there is nothing left to find out.
      return this.last?.phase === Phase.Live ? { kind: 'body', label: this.standing().role === 'detective' ? 'inspect the body' : 'identify the body' } : null;
    }
    return { kind: 'gun', label: gunPrompt(this.items.guns.find((g) => g.id === hit.id)!, this.sim) };
  }

  /** Whoever is under the crosshair, in plain sight: a teammate, or anybody in Impostor mode. */
  private aimedAt(): Target | null {
    const secret = this.mode === 'impostor', team = me()?.team ?? 'none';
    if (!secret && team === 'none') return null;
    const cam = this.cam, d = viewDir(cam.yaw, cam.pitch), range = NAME_RANGE * cam.zoom;
    let reach = this.map!.rays.raycast(cam, d, range)?.t ?? range, found: RemoteView | null = null;
    for (const r of this.remotes.values()) {
      const h = rayPlayer(cam, d, reach, r);
      if (h) { reach = h.t; found = r; }
    }
    if (!found || found.cloaked || (!secret && found.team !== team)) return null;
    if (clouded(this.items.clouds, cam, { x: cam.x + d.x * reach, y: cam.y + d.y * reach, z: cam.z + d.z * reach }, this.serverTick, this.map!.rays)) return null;
    const who = rosterOf(found.idx), name = nameOf(found.idx);
    if (!secret) return { name, color: TEAM_COLOR[team], tag: found.hp <= HEALTH_MAX ? `${found.hp} health` : '' };
    const paint = PLAYER_COLORS[found.idx], role = who?.role ?? (this.mates.includes(found.idx) ? 'impostor' : null);
    return { name, color: paint?.hex ?? TEAM_COLOR.none, tag: role ? ROLE_NAME[role] : paint?.name ?? '' };
  }

  /** Seconds left of whichever ability is running. */
  private abilityLeft(self: SelfSnap | null): number {
    if (!self || !this.alive) return 0;
    // A shield that was already up when we reconnected has an unknown end, but it is still there.
    const shield = self.overshield > 0 ? Math.max(1, this.aegisLeft(this.myIdx)) : 0;
    return Math.ceil(Math.max(this.sim.haste, self.cloak / TICK_RATE, shield) * 10) / 10;
  }

  private zoneHud(): Pick<HudState, 'zoneName' | 'zoneHolder' | 'zoneMoves' | 'inZone'> {
    const z = this.zone, def = z && this.map!.def.hotspots[z.index], s = this.sim;
    if (!z || !def) return { zoneName: '', zoneHolder: 'none', zoneMoves: 0, inZone: false };
    return { zoneName: def.name, zoneHolder: z.holder, zoneMoves: Math.ceil(z.moves / TICK_RATE), inZone: this.alive && inZone(def, s.x, s.y, s.z) };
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
    const { role, mates } = this.standing();
    setHud({
      alive: this.alive, shielded: l.self?.shielded ?? false,
      hp: l.self?.hp ?? 0, armor: l.self?.armor ?? 0,
      slot, primary: s.primary, secondary: s.secondary,
      stamina: Math.round(s.stamina * 50) / 50, winded: s.winded, sprinting: this.alive && s.sprint > 0.5,
      nades: s.nades.join(','), nade: s.nade,
      ability: s.ability, boost: s.boost, charges: s.charges, abilityLeft: this.abilityLeft(l.self), overshield: this.alive ? l.self?.overshield ?? 0 : 0,
      power: s.power, powerN: s.powerN,
      interact: this.alive && !act && l.phase !== Phase.MatchEnd ? this.prompt() : null,
      target: this.alive ? this.aimedAt() : null,
      ...this.zoneHud(), role, mates: mates.join(', '),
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
