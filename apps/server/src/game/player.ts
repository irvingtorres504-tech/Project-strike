import {
  createSim, lerp, lerpAngle, SNAPSHOT_EVERY,
  type Cmd, type GameEvent, type Loadout, type Pose, type PlayerSim, type Role, type ServerToClient, type Team,
} from '@strike/shared';

/** Where a player's outgoing messages go. A live socket in production, a stub in tests. */
export interface Sink {
  send<K extends keyof ServerToClient>(event: K, ...args: Parameters<ServerToClient[K]>): void;
  /** May be dropped when the connection is congested. */
  sendVolatile<K extends keyof ServerToClient>(event: K, ...args: Parameters<ServerToClient[K]>): void;
}

export const nullSink: Sink = { send() {}, sendVolatile() {} };

const HISTORY = 64;

export class Player {
  team: Team = 'none';
  /** Chosen in the menu. `sim` says what is really being carried. */
  loadout: Loadout = { primary: 'rifle', secondary: 'pistol', ability: 'overdrive' };
  sim: PlayerSim = createSim();
  yaw = 0;
  pitch = 0;
  hp = 0;
  armor = 0;
  alive = false;
  deployed = false;
  connected = true;
  using = false;

  spawnId = 0;
  spawnYaw = 0;
  respawnAt = 0;
  /** Nothing can hurt this player before this tick. */
  shieldUntil = 0;
  /** Damage an Aegis shield can still take, and when it fades. */
  overshield = 0;
  overshieldUntil = 0;
  /** Under Phantom until this tick. */
  cloakUntil = 0;

  kills = 0;
  deaths = 0;
  assists = 0;
  damage = 0;
  headshots = 0;
  score = 0;
  ping = 0;
  readonly damageFrom = new Map<number, number>();

  /* Impostor mode */
  role: Role | null = null;
  /** The body was identified, so everybody knows. */
  exposed = false;
  /** Offline for so long that the character was taken away. Holds until the next spawn. */
  absent = false;

  /* Input pipeline */
  queue: Cmd[] = [];
  lastSeq = 0;
  credit = 0;
  starved = 0;
  buffering = true;
  /** Buttons of the previous command, to act once per press. */
  buttons = 0;
  /** Earliest tick for the next drop or swap. */
  handsFree = 0;

  disconnectedAt = 0;
  readonly outbox: GameEvent[] = [];
  /** Has yet to be told what lies around, or how the roster looks to them alone. */
  needsWorld = false;
  needsRoster = false;

  private readonly hist = new Float32Array(HISTORY * 5);
  private histFrom = 0;
  private histTo = -1;

  constructor(readonly idx: number, readonly guestId: string, public name: string, public sink: Sink) {}

  /** Forget everything tied to the previous connection. */
  resetNet(sink: Sink): void {
    this.sink = sink;
    this.connected = true;
    this.queue = [];
    this.lastSeq = 0;
    // Never topped up: reconnecting over and over must not buy extra commands.
    this.credit = Math.min(this.credit, 10);
    this.starved = 0;
    this.buffering = true;
    this.buttons = 0;
    this.outbox.length = 0;
    this.needsWorld = true;
  }

  /** A new match: scores and the streak start over. */
  resetStats(): void {
    this.kills = this.deaths = this.assists = this.damage = this.headshots = this.score = 0;
    this.sim.boost = 0;
  }

  /** Off the field. What was picked up or switched on is lost; the streak is a matter for the rules of the mode. */
  down(): void {
    this.alive = false;
    this.using = false;
    this.overshield = this.cloakUntil = this.shieldUntil = 0;
    this.sim.charges = 0; this.sim.power = null; this.sim.powerN = 0;
  }

  /** Accept a decoded packet. Old and duplicate commands are ignored. */
  enqueue(cmds: Cmd[]): void {
    for (const c of cmds) {
      const last = this.queue.length ? this.queue[this.queue.length - 1]!.seq : this.lastSeq;
      if (c.seq > last) this.queue.push(c);
    }
    // A client that stalls and bursts keeps only the most recent ~2/3 s.
    if (this.queue.length > 40) this.queue.splice(0, this.queue.length - 40);
  }

  record(tick: number): void {
    const i = (tick % HISTORY) * 5;
    this.hist[i] = this.sim.x; this.hist[i + 1] = this.sim.y; this.hist[i + 2] = this.sim.z;
    this.hist[i + 3] = this.yaw; this.hist[i + 4] = this.sim.crouch;
    this.histTo = tick;
  }

  clearHistory(tick: number): void { this.histFrom = tick; this.histTo = -1; }

  /**
   * Pose as a client saw it at a fractional tick. Clients interpolate between
   * snapshots, so the rewind interpolates between those same ticks.
   */
  poseAt(tick: number): Pose {
    if (this.histTo < 0) return { x: this.sim.x, y: this.sim.y, z: this.sim.z, yaw: this.yaw, crouch: this.sim.crouch };
    const lo = Math.max(this.histFrom, this.histTo - HISTORY + 1);
    const fit = (t: number) => Math.min(this.histTo, Math.max(lo, t));
    const a = Math.floor(tick / SNAPSHOT_EVERY) * SNAPSHOT_EVERY;
    const t0 = fit(a), t1 = fit(a + SNAPSHOT_EVERY);
    const f = t1 > t0 ? Math.min(1, Math.max(0, (tick - t0) / (t1 - t0))) : 0;
    const i = (t0 % HISTORY) * 5, j = (t1 % HISTORY) * 5, h = this.hist;
    return {
      x: lerp(h[i]!, h[j]!, f), y: lerp(h[i + 1]!, h[j + 1]!, f), z: lerp(h[i + 2]!, h[j + 2]!, f),
      yaw: lerpAngle(h[i + 3]!, h[j + 3]!, f), crouch: lerp(h[i + 4]!, h[j + 4]!, f),
    };
  }
}
