import {
  Btn, decodeSnapshot, Phase, STREAK_KILLS, TICK_RATE,
  type Cause, type GameEvent, type Loadout, type RoomOptions, type RoomState, type RosterEntry, type Snapshot, type Team, type WorldItems,
} from '@strike/shared';
import type { Player, Sink } from '../src/game/player.ts';
import { Room } from '../src/game/room.ts';
import type { Rules } from '../src/game/rules.ts';

export const base: RoomOptions = {
  name: 'T', isPrivate: false, map: 'industrial', mode: 'bomb', maxPlayers: 10, roundsToWin: 3, dmMinutes: 3, hotspotGoal: 150,
};
export const quick: Partial<Rules> = { freezeSeconds: 0.2, liveSeconds: 8, bombSeconds: 4, endSeconds: 0.2, matchEndSeconds: 0.5, warmupCountdownSeconds: 0.2, plantSeconds: 0.5, defuseSeconds: 0.5 };
/** Long phases and no crates, for tests that need time and a quiet map. */
export const calm: Partial<Rules> = {
  ...quick, liveSeconds: 900, dmSeconds: 900, hotspotSeconds: 900, zoneSeconds: 900, prepSeconds: 0.2, impostorSeconds: 900, firstCrateSeconds: 1e6,
};

export type EventOf<K extends GameEvent['k']> = Extract<GameEvent, { k: K }>;

/** A scripted participant: feeds commands in, collects everything the server sends back. */
export class Bot {
  events: GameEvent[] = [];
  states: RoomState[] = [];
  snap: Snapshot | null = null;
  buttons = 0; yaw = 0; pitch = 0; seq = 0;
  p!: Player;
  readonly sink: Sink = {
    send: (event, ...args) => {
      if (event === 'ev') this.events.push(...(args[0] as unknown as GameEvent[]));
      if (event === 'room:state') this.states.push(args[0] as unknown as RoomState);
    },
    sendVolatile: (_event, ...args) => { this.snap = decodeSnapshot(args[0] as unknown as ArrayBuffer); },
  };
  constructor(readonly room: Room, readonly name: string) {}
  join(team?: Team, loadout?: Partial<Loadout>): this {
    this.p = this.room.join(`guest-${this.name}`, this.name, this.sink)!;
    if (team) this.room.setTeam(this.p, team);
    if (loadout) this.room.setLoadout(this.p, { ...this.p.loadout, ...loadout });
    this.room.deploy(this.p);
    return this;
  }
  send(): void {
    this.p.enqueue([{ seq: ++this.seq, buttons: this.buttons, yaw: this.yaw, pitch: this.pitch, viewTick: this.room.tick }]);
  }
  put(x: number, z: number, y = 0): void { Object.assign(this.p.sim, { x, y, z, vx: 0, vy: 0, vz: 0, grounded: true }); }
  lookAt(o: Bot, height = 1.2): void { const { x, y, z } = o.p.sim; this.aim(x, y + height, z); }
  aim(x: number, y: number, z: number): void {
    const dx = x - this.p.sim.x, dz = z - this.p.sim.z;
    this.yaw = Math.atan2(-dx, -dz);
    this.pitch = Math.atan2(y - (this.p.sim.y + 1.64), Math.hypot(dx, dz));
  }
  got<K extends GameEvent['k']>(k: K): EventOf<K>[] { return this.events.filter((e): e is EventOf<K> => e.k === k); }
  /** What this client last heard about the things lying around. */
  get world(): WorldItems { return this.got('world').at(-1)!.items; }
  /** What this client's scoreboard says about somebody. */
  sees(o: Bot): RosterEntry { return this.states.at(-1)!.players.find((e) => e.idx === o.p.idx)!; }
}

export function run(room: Room, seconds: number, bots: Bot[], each?: () => void): void {
  for (let i = 0; i < seconds * TICK_RATE; i++) { each?.(); for (const b of bots) if (b.p.connected) b.send(); room.step(); }
}
export function until(room: Room, bots: Bot[], cond: () => boolean, max = 30): void {
  for (let i = 0; i < max * TICK_RATE; i++) { if (cond()) return; for (const b of bots) if (b.p.connected) b.send(); room.step(); }
  throw new Error('condition never met');
}

export function duel(rules: Partial<Rules> = quick, opts: Partial<RoomOptions> = {}) {
  const room = new Room('TEST', { ...base, ...opts }, rules);
  const a = new Bot(room, 'Ana').join('attackers'), d = new Bot(room, 'Dan').join('defenders');
  const bots = [a, d];
  return { room, a, d, bots, live: () => until(room, bots, () => room.phase === Phase.Live) };
}

/**
 * A room of `n` players that is live, with spawn protection over and everyone lined up along the south-west wall of the
 * industrial map. Even ones attack, odd ones defend.
 */
export function party(n: number, opts: Partial<RoomOptions>, rules: Partial<Rules> = calm, loadout?: Partial<Loadout>) {
  const room = new Room('TEST', { ...base, ...opts }, { ...calm, ...rules });
  const bots = Array.from({ length: n }, (_, i) => new Bot(room, `P${i}`).join(i % 2 ? 'defenders' : 'attackers', loadout));
  until(room, bots, () => room.phase === Phase.Live);
  const wait = (seconds: number, each?: () => void): void => run(room, seconds, bots, each);
  wait(1.7);
  bots.forEach((b, i) => { b.put(-34 + i, 29); b.events.length = 0; });
  return {
    room, bots, wait,
    until: (cond: () => boolean, max?: number) => until(room, bots, cond, max),
    /** Press a key for a moment and let go. */
    tap(b: Bot, button: number): void {
      const held = b.buttons;
      b.buttons = held | button; wait(0.05);
      b.buttons = held; wait(0.15);
    },
    /** Fill the boost and set the ability off. */
    ability(b: Bot): void { b.p.sim.boost = STREAK_KILLS; this.tap(b, Btn.Ability); },
    /** Put a crate power in somebody's hands and use it. */
    power(b: Bot, id: NonNullable<Player['sim']['power']>, uses = 1): void { b.p.sim.power = id; b.p.sim.powerN = uses; this.tap(b, Btn.Power); },
    /** Kill somebody on the spot. */
    slay(victim: Bot, by: Bot | null, cause: Cause = 'rifle'): void {
      victim.p.shieldUntil = 0;
      room.hurt(victim.p, by?.p ?? null, { raw: 999, health: 999, armor: 0 }, 'body', cause, 1, 0);
    },
  };
}
export type Party = ReturnType<typeof party>;
