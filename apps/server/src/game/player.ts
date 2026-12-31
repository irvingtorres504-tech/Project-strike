import {
  createSim, lerp, lerpAngle, SNAPSHOT_EVERY,
  type Cmd, type GameEvent, type Pose, type PlayerSim, type PrimaryId, type ServerToClient, type Team,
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
  primary: PrimaryId = 'rifle';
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
  shieldUntil = 0;

  kills = 0;
  deaths = 0;
  assists = 0;
  damage = 0;
  headshots = 0;
  ping = 0;
  readonly damageFrom = new Map<number, number>();

  /* Input pipeline */
  queue: Cmd[] = [];
  lastSeq = 0;
  credit = 0;
  starved = 0;
  buffering = true;

  disconnectedAt = 0;
  readonly outbox: GameEvent[] = [];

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
    this.outbox.length = 0;
  }

  resetStats(): void {
    this.kills = this.deaths = this.assists = this.damage = this.headshots = 0;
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
