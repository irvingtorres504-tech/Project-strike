// Load check: full rooms of protocol-level clients that run, turn and fire, to measure server work and bandwidth.
// These are test traffic only. The game itself never adds artificial players.
//   npm run test:load -- 4      four rooms of ten
import { spawn } from 'node:child_process';
import path from 'node:path';
import { io, type Socket } from 'socket.io-client';
import { Btn, encodeCmds, PROTOCOL_VERSION, type JoinResult, type RoomOptions } from '@strike/shared';

const ROOMS = Number(process.argv[2] ?? 2), SECONDS = 10, PORT = 4555, url = `http://localhost:${PORT}`;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [path.join(import.meta.dirname, '../apps/server/dist/index.js')], {
  env: { ...process.env, PORT: String(PORT), NODE_ENV: 'production', AUTH_SECRET: 'only-for-local-load-tests' }, stdio: ['ignore', 'ignore', 'inherit'],
});

interface Client { s: Socket; down: number; up: number; frames: number }

async function connect(name: string): Promise<Client> {
  const s = io(url, { transports: ['websocket'], forceNew: true, auth: { v: PROTOCOL_VERSION, name } });
  await new Promise<void>((ok, bad) => { s.on('session', () => ok()); s.on('connect_error', bad); });
  const c: Client = { s, down: 0, up: 0, frames: 0 };
  s.io.engine.on('packet', (p: { data?: unknown }) => { c.down += size(p.data); });
  s.io.engine.on('packetCreate', (p: { data?: unknown }) => { c.up += size(p.data); });
  s.on('s', () => { c.frames++; });
  return c;
}
// Payload plus the WebSocket frame header.
const size = (d: unknown): number => (typeof d === 'string' ? Buffer.byteLength(d) : d instanceof ArrayBuffer ? d.byteLength : ArrayBuffer.isView(d) ? d.byteLength : 0) + 4;
const ask = <T>(s: Socket, ev: string, ...a: unknown[]): Promise<T> => new Promise((ok, bad) => { s.emit(ev, ...a, (r: { ok: boolean; data: T; error: string }) => (r.ok ? ok(r.data) : bad(new Error(r.error)))); });

try {
  for (let i = 0; ; i++) { try { await fetch(`${url}/healthz`); break; } catch { if (i > 60) throw new Error('The server did not start'); await sleep(100); } }
  const clients: Client[] = [];
  for (let r = 0; r < ROOMS; r++) {
    const opts: RoomOptions = { name: `Load ${r}`, isPrivate: true, map: r % 2 ? 'desert' : 'industrial', mode: 'deathmatch', maxPlayers: 10, roundsToWin: 5, dmMinutes: 10 };
    const host = await connect(`L${r}-0`), { room } = await ask<JoinResult>(host.s, 'room:create', opts);
    const rest = await Promise.all(Array.from({ length: 9 }, (_, i) => connect(`L${r}-${i + 1}`)));
    for (const c of rest) await ask(c.s, 'room:join', room.code);
    clients.push(host, ...rest);
  }
  await Promise.all(clients.map((c) => ask(c.s, 'player:deploy')));
  await sleep(5500);
  for (const c of clients) c.down = c.up = c.frames = 0;
  const seq = clients.map(() => 1), yaw = clients.map((_, i) => i), t0 = performance.now();
  let sent = 0;
  while (performance.now() - t0 < SECONDS * 1000) {
    while (sent < ((performance.now() - t0) / 1000) * 30) {
      sent++;
      clients.forEach((c, i) => {
        yaw[i] = yaw[i]! + 0.05 * Math.sin(sent / 20 + i);
        const buttons = Btn.Forward | (sent % 90 < 30 ? Btn.Fire : 0) | (sent % 70 === i ? Btn.Jump : 0), base = seq[i]!;
        seq[i] = base + 2;
        c.s.emit('in', encodeCmds([0, 1].map((k) => ({ seq: base + k, buttons, yaw: yaw[i]! % 6, pitch: 0, viewTick: 0 }))));
      });
    }
    await sleep(4);
  }
  const span = (performance.now() - t0) / 1000, health = await fetch(`${url}/healthz`).then((r) => r.json()) as { tickMs: number; players: number };
  const avg = (k: 'down' | 'up' | 'frames'): number => clients.reduce((s, c) => s + c[k], 0) / clients.length / span;
  console.log(`${ROOMS} rooms, ${health.players} players, everyone moving and firing for ${span.toFixed(0)} s`);
  console.log(`server work per 16.7 ms tick: ${health.tickMs} ms`);
  console.log(`per player: ${(avg('down') / 1024).toFixed(1)} KB/s down, ${(avg('up') / 1024).toFixed(1)} KB/s up, ${avg('frames').toFixed(1)} snapshots/s`);
  for (const c of clients) c.s.disconnect();
  if (avg('frames') < 18) { console.error('Snapshots fell below 18 per second'); process.exitCode = 1; }
} finally { server.kill(); }
