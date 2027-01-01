import { randomInt } from 'node:crypto';
import {
  cleanName, DM, GAME_MODES, HOTSPOT, IMPOSTOR, MAP_IDS, MAX_PLAYERS, MIN_PLAYERS, Phase, RECONNECT, ROUND_WIN_OPTIONS, TICK_RATE,
  type RoomOptions, type RoomSummary,
} from '@strike/shared';
import { Room, type MatchResult } from './room.ts';
import type { Rules } from './rules.ts';

// No 0/O, 1/I/L: codes get read aloud.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const STEP_MS = 1000 / TICK_RATE;

const pick = <T>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);

/** Coerce untrusted room settings into a valid configuration. */
export function sanitizeOptions(raw: unknown, base?: RoomOptions): RoomOptions {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const n = Number(o.maxPlayers), mode = pick(o.mode, GAME_MODES, base?.mode ?? 'bomb');
  const seats = Number.isInteger(n) ? n : base?.maxPlayers ?? MAX_PLAYERS;
  return {
    name: o.name === undefined && base ? base.name : cleanName(o.name, 'Strike Room', 28),
    isPrivate: typeof o.isPrivate === 'boolean' ? o.isPrivate : base?.isPrivate ?? false,
    map: pick(o.map, MAP_IDS, base?.map ?? 'industrial'),
    mode,
    // A room too small for its mode would wait for players forever.
    maxPlayers: Math.max(mode === 'impostor' ? IMPOSTOR.minPlayers : MIN_PLAYERS, Math.min(MAX_PLAYERS, seats)),
    roundsToWin: pick(o.roundsToWin, ROUND_WIN_OPTIONS, base?.roundsToWin ?? 5),
    dmMinutes: pick<number>(o.dmMinutes, DM.minuteOptions, base?.dmMinutes ?? 5),
    hotspotGoal: pick<number>(o.hotspotGoal, HOTSPOT.goalOptions, base?.hotspotGoal ?? 150),
  };
}

/** Owns every room and the fixed-rate loop that advances them. */
export class RoomManager {
  readonly rooms = new Map<string, Room>();
  /** Smoothed milliseconds spent per tick, for the health endpoint. */
  load = 0;
  onMatchEnd: (r: MatchResult) => void = () => {};
  private timer: NodeJS.Timeout | null = null;
  private last = 0;
  private owed = 0;

  constructor(private readonly maxRooms: number, private readonly rules: Partial<Rules> = {}) {}

  start(): void {
    this.last = performance.now();
    const loop = (): void => {
      const now = performance.now();
      this.owed += now - this.last;
      this.last = now;
      // After a long stall, skip ahead instead of simulating a burst.
      if (this.owed > 250) this.owed = 250;
      let ran = 0;
      while (this.owed >= STEP_MS) { this.owed -= STEP_MS; this.step(); ran++; }
      if (ran) this.load = this.load * 0.95 + ((performance.now() - now) / ran) * 0.05;
      this.timer = setTimeout(loop, Math.max(1, STEP_MS - this.owed - 1));
    };
    loop();
  }

  stop(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; }

  private step(): void {
    for (const room of this.rooms.values()) {
      try {
        room.step();
      } catch (err) {
        // One broken match must never take the others down.
        console.error(`[room ${room.code}] crashed and was closed`, err);
        for (const p of room.players.values()) p.sink.send('room:closed', 'The match hit an internal error and was closed.');
        this.rooms.delete(room.code);
        continue;
      }
      const idle = room.emptySince ? room.tick - room.emptySince : 0;
      const keep = room.players.size === 0 ? 0 : RECONNECT.slotSeconds;
      if (idle > keep * TICK_RATE) this.rooms.delete(room.code);
    }
  }

  create(options: RoomOptions): Room | null {
    if (this.rooms.size >= this.maxRooms) {
      // Full: give up the room that has been without anyone online the longest before turning people away.
      const waiting = (r: Room): number => (r.phase === Phase.Warmup ? 1e9 : 0) + r.tick - r.emptySince;
      const idle = [...this.rooms.values()].filter((r) => r.emptySince > 0).sort((a, b) => waiting(b) - waiting(a))[0];
      if (!idle) return null;
      this.rooms.delete(idle.code);
    }
    let code: string;
    do code = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    while (this.rooms.has(code));
    const room = new Room(code, options, this.rules);
    room.onMatchEnd = (r) => this.onMatchEnd(r);
    this.rooms.set(code, room);
    return room;
  }

  list(): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((r) => !r.options.isPrivate && r.players.size > 0)
      .map((r) => r.summary())
      .sort((a, b) => b.players - a.players)
      .slice(0, 50);
  }

  /** The busiest public room with space, or a new one. */
  quick(): Room | null {
    const open = [...this.rooms.values()]
      .filter((r) => !r.options.isPrivate && !r.full && r.connectedCount > 0)
      .sort((a, b) => b.connectedCount - a.connectedCount)[0];
    return open ?? this.create(sanitizeOptions({ name: 'Quick Match', map: MAP_IDS[randomInt(MAP_IDS.length)] }));
  }

  get playerCount(): number {
    let n = 0;
    for (const r of this.rooms.values()) n += r.connectedCount;
    return n;
  }
}
