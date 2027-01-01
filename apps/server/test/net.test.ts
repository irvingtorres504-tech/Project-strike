import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Btn, decodeSnapshot, encodeCmds, Phase, PROTOCOL_VERSION,
  type ClientToServer, type Cmd, type GameEvent, type JoinResult, type RoomOptions, type RoomState, type RoomSummary,
  type ServerToClient, type SessionInfo, type Snapshot,
} from '@strike/shared';
import { createApp, type App } from '../src/app.ts';
import { config } from '../src/config.ts';
import { MemoryStore } from '../src/store.ts';

let app: App, url: string;
const opts: RoomOptions = { name: 'Sockets', isPrivate: true, map: 'industrial', mode: 'bomb', maxPlayers: 4, roundsToWin: 3, dmMinutes: 3, hotspotGoal: 150 };

beforeAll(async () => {
  app = createApp({ ...config, rules: { warmupCountdownSeconds: 0.3, freezeSeconds: 0.3, prepSeconds: 0.3 } }, new MemoryStore(), null);
  await new Promise<void>((r) => app.http.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(app.http.address() as AddressInfo).port}`;
});
afterAll(() => app.close());

/** A real network client: same transport, handshake and binary protocol as the browser. */
class Net {
  sock: Socket<ServerToClient, ClientToServer>;
  session!: SessionInfo;
  state: RoomState | null = null;
  snap: Snapshot | null = null;
  events: GameEvent[] = [];
  bytes = 0; snaps = 0;
  idx = -1; seq = 0;
  buttons = 0; yaw = 0; pitch = 0;
  private timer: NodeJS.Timeout | null = null;

  constructor(name: string, auth: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
    this.sock = io(url, { transports: ['websocket'], forceNew: true, reconnection: false, auth: { v: PROTOCOL_VERSION, name, ...auth }, ...extra });
    this.sock.on('session', (s) => (this.session = s));
    this.sock.on('room:state', (s) => (this.state = s));
    this.sock.on('ev', (e) => this.events.push(...e));
    this.sock.on('s', (d) => {
      const buf = d as unknown as Buffer;
      this.bytes += buf.byteLength; this.snaps++;
      this.snap = decodeSnapshot(Uint8Array.from(buf).buffer);
    });
  }
  async ready(): Promise<this> { await wait(() => !!this.session); return this; }
  ask<T>(event: keyof ClientToServer, ...args: unknown[]): Promise<T> {
    return new Promise((res, rej) => {
      (this.sock as unknown as Socket).emit(event as string, ...args, (r: { ok: boolean; data: T; error: string }) => (r.ok ? res(r.data) : rej(new Error(r.error))));
    });
  }
  async enter(code: string): Promise<JoinResult> {
    const r = await this.ask<JoinResult>('room:join', code);
    this.idx = r.idx; return r;
  }
  play(): void {
    this.timer = setInterval(() => {
      const cmds: Cmd[] = [0, 1].map(() => ({ seq: ++this.seq, buttons: this.buttons, yaw: this.yaw, pitch: this.pitch, viewTick: (this.snap?.tick ?? 0) - 6 }));
      this.sock.emit('in', encodeCmds(cmds));
    }, 1000 / 30);
  }
  other(idx: number) { return this.snap?.others.find((o) => o.idx === idx); }
  close(): void { if (this.timer) clearInterval(this.timer); this.sock.disconnect(); }
}

async function wait(cond: () => boolean, ms = 6000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 15)); }
}

// Rooms are isolated, so these can share one server and run side by side.
describe.concurrent('real socket clients', () => {
  it('create a private room, join by code, see each other move, fight and score', async () => {
    const a = await new Net('Ana').ready(), b = await new Net('Beto').ready();
    const made = await a.ask<JoinResult>('room:create', opts);
    a.idx = made.idx;
    expect(made.room.code).toMatch(/^[A-Z2-9]{5}$/);
    expect(await b.ask<RoomSummary[]>('room:list')).toEqual([]);
    await b.enter(made.room.code.toLowerCase());
    await a.ask('player:team', 'attackers'); await b.ask('player:team', 'defenders');
    await a.ask('player:deploy'); await b.ask('player:deploy');
    a.play(); b.play();
    await wait(() => a.snap?.phase === Phase.Live && !!a.other(b.idx) && !!b.other(a.idx));

    // Movement made by one client arrives at the other through the server.
    const before = { ...b.other(a.idx)! };
    a.buttons = Btn.Forward; a.yaw = 0.4;
    await wait(() => Math.hypot(b.other(a.idx)!.x - before.x, b.other(a.idx)!.z - before.z) > 1.5);
    a.buttons = 0;
    await wait(() => Math.abs(b.other(a.idx)!.x - a.snap!.self!.sim.x) < 0.05 && Math.abs(b.other(a.idx)!.z - a.snap!.self!.sim.z) < 0.05);
    expect(b.other(a.idx)!.yaw).toBeCloseTo(0.4, 2);

    // Events sent in the same tick must not push snapshots out.
    const from = { tick: b.snap!.tick, snaps: b.snaps };
    for (let i = 0; i < 40; i++) { app.manager.rooms.get(made.room.code)!.players.get(b.idx)!.outbox.push({ k: 'roundLive' }); await new Promise((r) => setTimeout(r, 12)); }
    expect((b.snaps - from.snaps) / ((b.snap!.tick - from.tick) / 3)).toBeGreaterThan(0.95);

    // Bring them face to face on the server, then shoot over the network.
    const room = app.manager.rooms.get(made.room.code)!;
    Object.assign(room.players.get(a.idx)!.sim, { x: 0, y: 0, z: 26.5, vx: 0, vz: 0 });
    Object.assign(room.players.get(b.idx)!.sim, { x: 0, y: 0, z: 23, vx: 0, vz: 0 });
    a.yaw = 0; a.pitch = -0.1;
    await new Promise((r) => setTimeout(r, 400));
    a.buttons = Btn.Fire;
    await wait(() => b.snap!.self!.hp < 100);
    await wait(() => !b.snap!.self!.alive);
    a.buttons = 0;
    await wait(() => a.state!.players.find((p) => p.idx === a.idx)!.kills === 1 && a.state!.scoreAttackers === 1);
    expect(b.events.some((e) => e.k === 'kill' && e.killer === a.idx && e.victim === b.idx)).toBe(true);
    expect(b.events.some((e) => e.k === 'roundEnd' && e.winner === 'attackers')).toBe(true);
    expect(b.bytes / b.snaps).toBeLessThan(140);
    a.close(); b.close();
  });

  it('keeps rooms isolated', async () => {
    const [a, b, c] = await Promise.all(['A', 'B', 'C'].map((n) => new Net(n).ready()));
    const r1 = await a!.ask<JoinResult>('room:create', opts), r2 = await b!.ask<JoinResult>('room:create', { ...opts, map: 'desert' });
    await c!.enter(r2.room.code);
    for (const n of [a!, b!, c!]) { await n.ask('player:deploy'); n.play(); }
    await wait(() => !!b!.snap?.others.length && !!a!.snap && !!a!.state);
    expect(a!.snap!.others).toHaveLength(0);
    expect(a!.state!.players).toHaveLength(1);
    expect(a!.events.every((e) => e.k !== 'spawn' || e.p === r1.idx)).toBe(true);
    for (const n of [a!, b!, c!]) n.close();
  });

  it('resumes the same slot after a dropped connection', async () => {
    const a = await new Net('Ana').ready(), b = await new Net('Beto').ready();
    const { room } = await a.ask<JoinResult>('room:create', opts);
    await b.enter(room.code);
    await a.ask('player:deploy'); await b.ask('player:deploy');
    a.play(); b.play();
    await wait(() => b.snap?.phase === Phase.Live);
    const idx = b.idx, token = b.session.sessionToken;
    b.close();
    await wait(() => a.state?.players.find((p) => p.idx === idx)?.connected === false);
    expect(a.other(idx)).toBeTruthy();
    const back = await new Net('Beto', { sessionToken: token }).ready();
    expect(back.session.resumeCode).toBe(room.code);
    expect(await back.enter(room.code)).toMatchObject({ idx, resumed: true });
    // Input counters never restart while the page lives, so packets that were still on their way do no harm.
    back.seq = b.seq + 500;
    back.play();
    await wait(() => !!back.snap?.self?.alive && back.snap.ack > 0);
    const from = { ...back.snap!.self!.sim };
    back.buttons = Btn.Forward; back.yaw = back.snap!.self!.spawnYaw;
    await wait(() => Math.hypot(back.snap!.self!.sim.x - from.x, back.snap!.self!.sim.z - from.z) > 1);
    await wait(() => a.state!.players.find((p) => p.idx === idx)!.connected);
    a.close(); back.close();
  });

  it('tells everyone in Impostor mode only what they may know, also in the answer to coming back', async () => {
    const all = await Promise.all(['A', 'B', 'C'].map((n) => new Net(n).ready())) as [Net, Net, Net];
    const { room, idx } = await all[0].ask<JoinResult>('room:create', { ...opts, mode: 'impostor' });
    all[0].idx = idx;
    await all[1].enter(room.code); await all[2].enter(room.code);
    for (const n of all) { await n.ask('player:deploy'); n.play(); }
    await wait(() => all.every((n) => n.events.some((e) => e.k === 'role') && n.state?.phase === Phase.Live));
    const live = app.manager.rooms.get(room.code)!, player = (n: Net) => live.players.get(n.idx)!;
    const killer = all.find((n) => player(n).role === 'impostor')!, [victim, witness] = all.filter((n) => n !== killer) as [Net, Net];
    live.hurt(player(victim), player(killer), { raw: 999, health: 999, armor: 0 }, 'head', 'rifle', 1, 0);
    await wait(() => killer.events.some((e) => e.k === 'kill') && witness.events.some((e) => e.k === 'kill'));
    const token = witness.session.sessionToken;
    witness.close();
    const back = await new Net('C', { sessionToken: token }).ready(), { room: seen, resumed } = await back.enter(room.code);
    expect(resumed).toBe(true);
    for (const state of [seen, witness.state!]) {
      expect(state.players.find((p) => p.idx === killer.idx)).toMatchObject({ role: null, kills: 0, headshots: 0, damage: 0 });
      expect(state.players.find((p) => p.idx === victim.idx)).toMatchObject({ role: null, alive: true, deaths: 0 });
      expect(state.players.find((p) => p.idx === back.idx)).toMatchObject({ role: 'innocent' });
    }
    expect(witness.events.filter((e) => e.k === 'kill')).toEqual([expect.objectContaining({ killer: 255, secret: true })]);
    await wait(() => back.events.some((e) => e.k === 'role') && back.events.some((e) => e.k === 'world' && e.items.bodies.length === 1));
    for (const n of [killer, victim, back]) n.close();
  });

  it('answers bad requests with errors instead of crashing', async () => {
    const a = await new Net('Ana').ready();
    await expect(a.ask('room:join', 'NOPE9')).rejects.toThrow(/No room/);
    await expect(a.ask('room:join', { evil: true })).rejects.toThrow(/No room/);
    await expect(a.ask('player:deploy')).rejects.toThrow(/not in a room/);
    const { room } = await a.ask<JoinResult>('room:create', { ...opts, maxPlayers: 2 });
    const kit = { primary: 'lmg', secondary: 'revolver', ability: 'recon' };
    for (const bad of ['nuke', null, 7, [], { ...kit, primary: 'pistol' }, { ...kit, primary: undefined }, { ...kit, secondary: 'knife' }, { ...kit, ability: 'dash' }, { ...kit, ability: { toString: 0 } }]) {
      await expect(a.ask('player:loadout', bad)).rejects.toThrow(/Unknown/);
    }
    await a.ask('player:loadout', { ...kit, hp: 999 });
    expect(app.manager.rooms.get(room.code)!.players.get(0)!.loadout).toEqual(kit);
    // Refusals count against the rate limit, so give it a moment.
    await new Promise((r) => setTimeout(r, 700));
    const raw = a.sock as unknown as Socket;
    for (const junk of [null, 'x', 42, {}, new ArrayBuffer(3), new Uint8Array(5000)]) raw.emit('in', junk);
    // An object that cannot become a number once ended the whole process.
    for (const junk of [{ toString: 0, valueOf: 0 }, null, 'x', -1, [], Infinity]) raw.emit('net:ping', junk, () => {});
    raw.emit('room:create'); raw.emit('player:team', 'attackers', 'not a function'); raw.emit('net:ping', NaN);
    const b = await new Net('B').ready(), c = await new Net('C').ready();
    await b.enter(room.code);
    await expect(c.enter(room.code)).rejects.toThrow(/full/);
    await expect(b.ask('room:configure', { map: 'desert' })).rejects.toThrow(/host/);
    await a.ask('room:configure', { map: 'desert' });
    await wait(() => b.state?.map === 'desert');
    const health = await fetch(`${url}/healthz`).then((r) => r.json());
    expect(health).toMatchObject({ status: 'ok' });
    for (const n of [a, b, c]) n.close();
  });

  it('rejects foreign origins and outdated clients', async () => {
    const refused = (n: Net) => new Promise<string>((r) => n.sock.on('connect_error', (e) => r(e.message)));
    expect(await refused(new Net('X', {}, { extraHeaders: { Origin: 'https://evil.example' } }))).toBeTruthy();
    expect(await refused(new Net('X', { v: 0 }))).toBe('version');
    const ok = await new Net('X', {}, { extraHeaders: { Origin: url } }).ready();
    ok.close();
  });
});
