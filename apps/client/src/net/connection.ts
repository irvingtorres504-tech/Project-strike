import { io, type Socket } from 'socket.io-client';
import {
  PROTOCOL_VERSION, type ClientToServer, type JoinResult, type Loadout, type RoomOptions, type ServerToClient,
} from '@strike/shared';
import { game } from '../game/game.ts';
import { app, setApp, toast } from '../state/app.ts';
import { settings, useSettings } from '../state/settings.ts';
import { forget, read, write } from '../state/storage.ts';

/** Same origin unless the client is hosted separately from the game server. */
export const SERVER_URL: string = (import.meta.env.VITE_SERVER_URL as string | undefined)?.replace(/\/$/, '') || window.location.origin;

export const socket: Socket<ServerToClient, ClientToServer> = io(SERVER_URL, {
  transports: ['websocket', 'polling'],
  autoConnect: false,
  reconnectionDelay: 400,
  reconnectionDelayMax: 3000,
  auth: (cb) => cb({
    v: PROTOCOL_VERSION,
    name: app().name,
    // Per tab, so two tabs are two players. The guest profile is shared by the browser.
    sessionToken: read('session', 'strike.session'),
    guestToken: read('local', 'strike.guest'),
  }),
});

let rtt = 0;
/** Raised whenever an answer about our seat stops mattering, so late ones are ignored. */
let seatRequest = 0;
/** The player has left, but the server has not confirmed it yet. */
let leaving = false;

/** The server answered, and the answer was no. Any other failure means there was no answer. */
class Refused extends Error {}

/** Send a request and wait for the server's answer. */
export function ask<T>(event: keyof ClientToServer, ...args: unknown[]): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!socket.connected) return reject(new Error('Not connected to the server yet.'));
    const timer = setTimeout(() => reject(new Error('The server did not answer. Check your connection.')), 8000);
    (socket as unknown as Socket).emit(event as string, ...args, (r: { ok: true; data: T } | { ok: false; error: string }) => {
      clearTimeout(timer);
      if (r.ok) resolve(r.data); else reject(new Refused(r.error));
    });
  });
}

/** What the player has chosen, as the server wants it. */
const loadout = (): Loadout => { const { primary, secondary, ability } = settings(); return { primary, secondary, ability }; };

function entered(r: JoinResult): void {
  leaving = false;
  setApp({ room: r.room, myIdx: r.idx, invite: '', overlay: 'none' });
  const url = new URL(location.href);
  url.searchParams.set('room', r.room.code);
  history.replaceState(null, '', url);
  game.enterRoom(r.room.map, r.idx, r.resumed);
  const self = r.room.players.find((p) => p.idx === r.idx);
  if (r.resumed && self?.deployed) { setApp({ screen: 'playing' }); game.begin(); } else setApp({ screen: 'lobby' });
  void ask('player:loadout', loadout()).catch(() => {});
}

function clearRoom(): void {
  seatRequest++;
  game.leaveRoom();
  if (document.pointerLockElement) document.exitPointerLock();
  const url = new URL(location.href);
  url.searchParams.delete('room');
  history.replaceState(null, '', url);
  setApp({ room: null, myIdx: -1, screen: 'menu', overlay: 'none' });
}

/** A reload or a dropped connection: take the same seat again, asking until there is an answer. */
function resume(code: string): void {
  const mine = ++seatRequest;
  ask<JoinResult>('room:join', code).then((r) => { if (mine === seatRequest) entered(r); }, (err: Error) => {
    if (mine !== seatRequest) return;
    if (!(err instanceof Refused)) { if (socket.connected) resume(code); return; }
    if (app().room) { clearRoom(); toast('That match is over.', true); }
  });
}

/** Tell the server we are gone. If the connection is failing, the next one repeats it. */
async function sayLeft(): Promise<void> {
  leaving = true;
  try { await ask('room:leave'); leaving = false; } catch (err) { if (err instanceof Refused) leaving = false; }
}

/** Run a request with a busy flag, surfacing failures as a toast. */
async function guarded<T>(fn: () => Promise<T>): Promise<T | undefined> {
  if (app().busy) return undefined;
  setApp({ busy: true });
  try { return await fn(); } catch (err) { toast((err as Error).message, true); return undefined; } finally { setApp({ busy: false }); }
}

export const actions = {
  async rename(name: string): Promise<void> {
    setApp({ name });
    write('local', 'strike.name', name);
    if (socket.connected) await ask<string>('player:name', name).catch(() => {});
  },
  quick: () => guarded(async () => entered(await ask<JoinResult>('room:quick'))),
  create: (o: RoomOptions) => guarded(async () => entered(await ask<JoinResult>('room:create', o))),
  join: (code: string) => guarded(async () => entered(await ask<JoinResult>('room:join', code))),
  /** Leaving is immediate for the player, whatever the network is doing. */
  leave(): void { clearRoom(); void sayLeft(); },
  configure: (o: Partial<RoomOptions>) => guarded(() => ask('room:configure', o)),
  team: (t: 'attackers' | 'defenders' | 'auto') => guarded(() => ask('player:team', t)),
  /** Change part of the loadout, or all of it. */
  async loadout(change: Partial<Loadout>): Promise<void> {
    useSettings.getState().set(change);
    if (app().room) await ask('player:loadout', loadout()).catch((e: Error) => toast(e.message, true));
  },
  deploy: () => guarded(async () => {
    await ask('player:deploy');
    setApp({ screen: 'playing', overlay: 'none' });
    game.begin();
  }),
};

socket.on('connect', () => setApp({ conn: 'online' }));
socket.on('disconnect', (reason) => {
  seatRequest++;
  setApp({ conn: 'lost' });
  game.pauseNet();
  // Only happens when another tab, usually a duplicate of this one, has taken over its identity.
  // Carry on as a separate player instead of fighting over it.
  if (reason === 'io server disconnect') { forget('session', 'strike.session'); socket.connect(); }
});
socket.on('connect_error', (err) => {
  if (err.message === 'version') { setApp({ conn: 'outdated' }); socket.disconnect(); return; }
  // Some networks block WebSocket. From now on start with plain requests and upgrade when possible.
  socket.io.opts.transports = ['polling', 'websocket'];
  setApp({ conn: app().room ? 'lost' : 'connecting' });
});

socket.on('session', (s) => {
  write('session', 'strike.session', s.sessionToken);
  write('local', 'strike.guest', s.guestToken);
  if (!app().name) setApp({ name: s.name });
  const { room, invite } = app();
  if (s.resumeCode && leaving) void sayLeft();
  // An invitation to a different room wins over the seat this tab still holds.
  else if (s.resumeCode && (room || !invite || invite === s.resumeCode)) resume(s.resumeCode);
  else if (room) { clearRoom(); toast('The room closed while you were away.', true); }
});

socket.on('room:state', (room) => {
  const prev = app().room;
  if (!prev || prev.code !== room.code) return;
  setApp({ room });
  const self = room.players.find((p) => p.idx === app().myIdx);
  if (prev.map !== room.map || prev.mode !== room.mode) {
    game.enterRoom(room.map, app().myIdx);
    if (document.pointerLockElement) document.exitPointerLock();
    setApp({ screen: 'lobby', overlay: 'none' });
    toast('The host changed the match settings.');
  } else if (app().screen === 'playing' && self && !self.deployed) setApp({ screen: 'lobby', overlay: 'none' });
});

socket.on('room:closed', (reason) => {
  if (app().room) clearRoom();
  toast(reason, true);
});

// Packets that were on their way when the player left belong to nobody.
socket.on('s', (data) => {
  if (!app().room) return;
  const raw = data as unknown;
  game.onSnapshot(raw instanceof ArrayBuffer ? raw : new Uint8Array(raw as Uint8Array).buffer as ArrayBuffer);
});
socket.on('ev', (events) => { if (app().room) game.onEvents(events); });

setInterval(() => {
  if (!socket.connected) return;
  const t = performance.now();
  socket.emit('net:ping', rtt, () => {
    const now = performance.now() - t;
    rtt = rtt ? rtt * 0.7 + now * 0.3 : now;
    game.rtt = rtt;
  });
}, 2000);

game.sendInput = (packet) => { if (socket.connected) socket.emit('in', packet); };
