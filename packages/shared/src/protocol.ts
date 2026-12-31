import type { BombState, GameMode, MapId, Phase, Team } from './constants.ts';
import type { Cmd, PlayerSim } from './sim.ts';
import { PRIMARIES, type HitZone, type PrimaryId, type WeaponId } from './weapons.ts';

export const PROTOCOL_VERSION = 2;

/* ------------------------------------------------------------------ */
/* Low-rate messages: JSON over Socket.IO events                       */
/* ------------------------------------------------------------------ */

export interface RoomOptions {
  name: string;
  isPrivate: boolean;
  map: MapId;
  mode: GameMode;
  maxPlayers: number;
  roundsToWin: number;
  dmMinutes: number;
}

export interface RoomSummary {
  code: string;
  name: string;
  map: MapId;
  mode: GameMode;
  players: number;
  maxPlayers: number;
  phase: Phase;
}

export interface RosterEntry {
  /** Compact per-room index used by the binary protocol. */
  idx: number;
  name: string;
  team: Team;
  kills: number;
  deaths: number;
  assists: number;
  damage: number;
  headshots: number;
  ping: number;
  connected: boolean;
  /** False while the player is still in the room lobby. */
  deployed: boolean;
  alive: boolean;
}

export interface RoomState extends RoomOptions {
  code: string;
  hostIdx: number;
  players: RosterEntry[];
  scoreAttackers: number;
  scoreDefenders: number;
  round: number;
  /** Rounds that win the match being played. New settings apply to the next one. */
  goal: number;
  phase: Phase;
}

export type RoundReason = 'elimination' | 'time' | 'exploded' | 'defused' | 'forfeit';

/** Reliable gameplay events, delivered in order and batched per tick. */
export type GameEvent =
  | { k: 'shot'; p: number; w: WeaponId; h: boolean; o: [number, number, number]; y: number; x: number; s: number; sp: number }
  | { k: 'hit'; victim: number; dmg: number; zone: HitZone; kill: boolean; armor: boolean }
  | { k: 'hurt'; from: number; dmg: number; dx: number; dz: number }
  | { k: 'blood'; at: [number, number, number]; zone: HitZone; victim: number }
  | { k: 'kill'; killer: number; victim: number; assist: number; w: WeaponId | 'bomb' | 'fall'; head: boolean; dx: number; dz: number }
  | { k: 'spawn'; p: number }
  | { k: 'reload'; p: number }
  | { k: 'roundStart'; round: number; swapped: boolean }
  | { k: 'roundLive' }
  | { k: 'roundEnd'; winner: Team; reason: RoundReason }
  | { k: 'matchStart' }
  | { k: 'matchEnd'; winner: Team; winnerIdx: number }
  | { k: 'bombPicked'; p: number }
  | { k: 'bombDropped' }
  | { k: 'bombPlanted'; p: number; site: 'A' | 'B' }
  | { k: 'bombDefused'; p: number }
  | { k: 'bombExploded'; at: [number, number, number] }
  | { k: 'notice'; text: string };

export interface SessionInfo {
  sessionToken: string;
  guestToken: string;
  name: string;
  /** Room this session is still a member of, if it can be resumed. */
  resumeCode: string | null;
}

export interface JoinResult { room: RoomState; idx: number; resumed: boolean }
export type Ack<T> = (res: { ok: true; data: T } | { ok: false; error: string }) => void;

export interface LeaderboardRow { name: string; kills: number; deaths: number; wins: number; matches: number }

export interface ClientToServer {
  'room:list': (cb: Ack<RoomSummary[]>) => void;
  'room:create': (opts: RoomOptions, cb: Ack<JoinResult>) => void;
  'room:join': (code: string, cb: Ack<JoinResult>) => void;
  'room:quick': (cb: Ack<JoinResult>) => void;
  'room:leave': (cb: Ack<null>) => void;
  'room:configure': (opts: Partial<RoomOptions>, cb: Ack<null>) => void;
  'player:name': (name: string, cb: Ack<string>) => void;
  'player:team': (team: Team | 'auto', cb: Ack<Team>) => void;
  'player:loadout': (primary: PrimaryId, cb: Ack<null>) => void;
  'player:deploy': (cb: Ack<null>) => void;
  /** Binary command packet, see encodeCmds. */
  in: (data: ArrayBuffer) => void;
  'net:ping': (lastRtt: number, cb: () => void) => void;
}

export interface ServerToClient {
  session: (info: SessionInfo) => void;
  'room:state': (state: RoomState) => void;
  'room:closed': (reason: string) => void;
  /** Binary snapshot, see encodeSnapshot. */
  s: (data: ArrayBuffer) => void;
  ev: (events: GameEvent[]) => void;
}

/* ------------------------------------------------------------------ */
/* High-rate messages: compact binary                                  */
/* ------------------------------------------------------------------ */

const POS_SCALE = 128;
const ANGLE_SCALE = 65536 / (Math.PI * 2);

class Writer {
  private readonly view: DataView;
  private at = 0;
  constructor(private readonly buf: ArrayBuffer) { this.view = new DataView(buf); }
  u8(v: number): void { this.view.setUint8(this.at, v); this.at += 1; }
  u16(v: number): void { this.view.setUint16(this.at, v, true); this.at += 2; }
  i16(v: number): void { this.view.setInt16(this.at, Math.max(-32768, Math.min(32767, Math.round(v))), true); this.at += 2; }
  u32(v: number): void { this.view.setUint32(this.at, v >>> 0, true); this.at += 4; }
  f32(v: number): void { this.view.setFloat32(this.at, v, true); this.at += 4; }
  pos(v: number): void { this.i16(v * POS_SCALE); }
  angle(v: number): void { this.u16(Math.round(v * ANGLE_SCALE) & 0xffff); }
  done(): ArrayBuffer { return this.buf.slice(0, this.at); }
}

class Reader {
  private readonly view: DataView;
  private at = 0;
  constructor(buf: ArrayBuffer) { this.view = new DataView(buf); }
  u8(): number { const v = this.view.getUint8(this.at); this.at += 1; return v; }
  u16(): number { const v = this.view.getUint16(this.at, true); this.at += 2; return v; }
  i16(): number { const v = this.view.getInt16(this.at, true); this.at += 2; return v; }
  u32(): number { const v = this.view.getUint32(this.at, true); this.at += 4; return v; }
  f32(): number { const v = this.view.getFloat32(this.at, true); this.at += 4; return v; }
  pos(): number { return this.i16() / POS_SCALE; }
  angle(): number { const a = this.u16() / ANGLE_SCALE; return a > Math.PI ? a - Math.PI * 2 : a; }
}

export const MAX_CMDS_PER_PACKET = 32;
const CMD_BYTES = 14;

export function encodeCmds(cmds: Cmd[]): ArrayBuffer {
  const w = new Writer(new ArrayBuffer(5 + cmds.length * CMD_BYTES));
  w.u32(cmds[0]?.seq ?? 0);
  w.u8(cmds.length);
  for (const c of cmds) { w.u16(c.buttons); w.f32(c.yaw); w.f32(c.pitch); w.f32(c.viewTick); }
  return w.done();
}

/** Returns null for anything malformed, so a hostile packet can never reach the simulation. */
export function decodeCmds(data: ArrayBuffer): Cmd[] | null {
  if (data.byteLength < 5) return null;
  const r = new Reader(data);
  const first = r.u32();
  const n = r.u8();
  if (n === 0 || n > MAX_CMDS_PER_PACKET || data.byteLength !== 5 + n * CMD_BYTES) return null;
  const out: Cmd[] = [];
  for (let i = 0; i < n; i++) {
    const buttons = r.u16(), yaw = r.f32(), pitch = r.f32(), viewTick = r.f32();
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch) || !Number.isFinite(viewTick)) return null;
    if (Math.abs(yaw) > 1e4) return null;
    out.push({ seq: first + i, buttons, yaw, pitch: Math.max(-1.55, Math.min(1.55, pitch)), viewTick });
  }
  return out;
}

export interface RemoteSnap {
  idx: number;
  alive: boolean;
  grounded: boolean;
  ads: boolean;
  reloading: boolean;
  using: boolean;
  shielded: boolean;
  x: number; y: number; z: number;
  yaw: number; pitch: number;
  crouch: number;
  weapon: number;
  /** 0-100 for teammates, 255 when hidden from this recipient. */
  hp: number;
}

export interface SelfSnap {
  alive: boolean;
  shielded: boolean;
  spawnId: number;
  spawnYaw: number;
  hp: number;
  armor: number;
  /** Ticks until respawn, 0 when alive or waiting for the next round. */
  respawn: number;
  sim: PlayerSim;
}

export interface BombSnap {
  state: BombState;
  /** Carrier index, or 255 when unknown to this recipient. */
  carrier: number;
  x: number; y: number; z: number;
  timer: number;
  /** 0-1 progress of the current plant or defuse, and who is doing it. */
  progress: number;
  actor: number;
}

export interface Snapshot {
  tick: number;
  ack: number;
  phase: Phase;
  /** Ticks left in the phase, 65535 when unlimited. */
  timeLeft: number;
  self: SelfSnap | null;
  bomb: BombSnap;
  others: RemoteSnap[];
}

export function encodeSnapshot(s: Snapshot): ArrayBuffer {
  const w = new Writer(new ArrayBuffer(160 + s.others.length * 16));
  w.u32(s.tick); w.u32(s.ack);
  w.u8(s.phase); w.u16(s.timeLeft);
  const b = s.bomb;
  w.u8(b.state);
  if (b.state !== 0) {
    w.u8(b.carrier); w.pos(b.x); w.pos(b.y); w.pos(b.z);
    w.u16(b.timer); w.u8(Math.round(b.progress * 255)); w.u8(b.actor);
  }
  w.u8(s.self ? 1 : 0);
  if (s.self) {
    const { sim: p } = s.self;
    w.u8((s.self.alive ? 1 : 0) | (s.self.shielded ? 2 : 0) | (p.grounded ? 4 : 0) | (p.jumpHeld ? 8 : 0) | (p.triggerHeld ? 16 : 0));
    w.u8(s.self.spawnId & 255); w.f32(s.self.spawnYaw);
    w.u8(Math.max(0, s.self.hp)); w.u8(Math.max(0, s.self.armor)); w.u16(s.self.respawn);
    w.f32(p.x); w.f32(p.y); w.f32(p.z); w.f32(p.vx); w.f32(p.vy); w.f32(p.vz);
    w.f32(p.crouch);
    w.u8(p.slot); w.u8(PRIMARIES.indexOf(p.primary));
    w.u8(p.mag[0]); w.u8(p.mag[1]); w.u8(p.reserve[0]); w.u8(p.reserve[1]);
    w.f32(p.cooldown); w.f32(p.reload); w.f32(p.draw);
    w.f32(p.rest[0]); w.f32(p.rest[1]); w.f32(p.rest[2]);
    w.f32(p.recoil); w.f32(p.punchPitch); w.f32(p.punchYaw); w.f32(p.ads);
  }
  w.u8(s.others.length);
  for (const o of s.others) {
    w.u8(o.idx);
    w.u8((o.alive ? 1 : 0) | (o.grounded ? 2 : 0) | (o.ads ? 4 : 0) | (o.reloading ? 8 : 0) | (o.using ? 16 : 0) | (o.shielded ? 32 : 0));
    w.pos(o.x); w.pos(o.y); w.pos(o.z);
    w.angle(o.yaw); w.i16(o.pitch * 10000);
    w.u8((o.weapon & 7) | (Math.round(o.crouch * 31) << 3));
    w.u8(o.hp);
  }
  return w.done();
}

export function decodeSnapshot(data: ArrayBuffer): Snapshot {
  const r = new Reader(data);
  const tick = r.u32(), ack = r.u32();
  const phase = r.u8() as Phase, timeLeft = r.u16();
  const bs = r.u8() as BombState;
  const bomb: BombSnap = { state: bs, carrier: 255, x: 0, y: 0, z: 0, timer: 0, progress: 0, actor: 255 };
  if (bs !== 0) {
    bomb.carrier = r.u8(); bomb.x = r.pos(); bomb.y = r.pos(); bomb.z = r.pos();
    bomb.timer = r.u16(); bomb.progress = r.u8() / 255; bomb.actor = r.u8();
  }
  let self: SelfSnap | null = null;
  if (r.u8()) {
    const f = r.u8();
    const spawnId = r.u8(), spawnYaw = r.f32(), hp = r.u8(), armor = r.u8(), respawn = r.u16();
    const x = r.f32(), y = r.f32(), z = r.f32(), vx = r.f32(), vy = r.f32(), vz = r.f32();
    const crouch = r.f32();
    const slot = r.u8() as 0 | 1 | 2, primary = PRIMARIES[r.u8()] ?? 'rifle';
    const mag: [number, number] = [r.u8(), r.u8()];
    const reserve: [number, number] = [r.u8(), r.u8()];
    self = {
      alive: (f & 1) !== 0, shielded: (f & 2) !== 0, spawnId, spawnYaw, hp, armor, respawn,
      sim: {
        x, y, z, vx, vy, vz, crouch, slot, primary, mag, reserve,
        grounded: (f & 4) !== 0, jumpHeld: (f & 8) !== 0, triggerHeld: (f & 16) !== 0,
        cooldown: r.f32(), reload: r.f32(), draw: r.f32(),
        rest: [r.f32(), r.f32(), r.f32()],
        recoil: r.f32(), punchPitch: r.f32(), punchYaw: r.f32(), ads: r.f32(),
      },
    };
  }
  const others: RemoteSnap[] = [];
  for (let n = r.u8(); n > 0; n--) {
    const idx = r.u8(), f = r.u8();
    const x = r.pos(), y = r.pos(), z = r.pos();
    const yaw = r.angle(), pitch = r.i16() / 10000;
    const wc = r.u8(), hp = r.u8();
    others.push({
      idx, x, y, z, yaw, pitch, hp,
      weapon: wc & 7, crouch: (wc >> 3) / 31,
      alive: (f & 1) !== 0, grounded: (f & 2) !== 0, ads: (f & 4) !== 0,
      reloading: (f & 8) !== 0, using: (f & 16) !== 0, shielded: (f & 32) !== 0,
    });
  }
  return { tick, ack, phase, timeLeft, self, bomb, others };
}

/* ------------------------------------------------------------------ */
/* Validation shared by both ends                                      */
/* ------------------------------------------------------------------ */

export function cleanName(raw: unknown, fallback = 'Operator', max = 16): string {
  if (typeof raw !== 'string') return fallback;
  // Strip control, bidi-override and markup characters; collapse whitespace.
  const s = raw.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff<>]/g, '')
    .replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, max).join('').trim() || fallback;
}

export const cleanCode = (raw: unknown): string =>
  typeof raw === 'string' ? raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) : '';
