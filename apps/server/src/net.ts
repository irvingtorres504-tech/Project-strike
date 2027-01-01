import { randomBytes } from 'node:crypto';
import type { Server as HttpServer, IncomingMessage } from 'node:http';
import { Server, type Socket } from 'socket.io';
import {
  cleanCode, cleanName, decodeCmds, isAbility, isPrimary, isSecondary, PROTOCOL_VERSION,
  type Ack, type ClientToServer, type JoinResult, type ServerToClient, type Team,
} from '@strike/shared';
import type { AuthProvider } from './auth.ts';
import { RoomManager, sanitizeOptions } from './game/manager.ts';
import { nullSink, type Player, type Sink } from './game/player.ts';
import type { Room } from './game/room.ts';

type Sock = Socket<ClientToServer, ServerToClient, Record<string, never>, { session: Session }>;

/** One browser tab. Survives reconnects, so its room slot can be resumed. */
interface Session {
  token: string;
  guestId: string;
  guestToken: string;
  name: string;
  socket: Sock | null;
  room: Room | null;
  player: Player | null;
  lastSeen: number;
}

class Bucket {
  private tokens: number;
  private at = Date.now();
  constructor(private readonly burst: number, private readonly perSecond: number) { this.tokens = burst; }
  take(): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.at) / 1000) * this.perSecond);
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens--;
    return true;
  }
}

/** Same-origin pages are always welcome; anything else must be listed in CLIENT_ORIGIN. */
export function originAllowed(req: IncomingMessage, allowed: string[]): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Not a browser: nothing to protect with an origin check.
  if (allowed.includes(origin)) return true;
  try {
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '');
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export interface NetOptions { auth: AuthProvider; clientOrigins: string[] }

export function attachNet(http: HttpServer, manager: RoomManager, opts: NetOptions): Server<ClientToServer, ServerToClient> {
  const io = new Server<ClientToServer, ServerToClient, Record<string, never>, { session: Session }>(http, {
    cors: opts.clientOrigins.length ? { origin: opts.clientOrigins } : undefined,
    allowRequest: (req, cb) => cb(null, originAllowed(req, opts.clientOrigins)),
    maxHttpBufferSize: 16 * 1024,
    perMessageDeflate: false,
    pingInterval: 10_000,
    pingTimeout: 12_000,
    serveClient: false,
  });

  const sessions = new Map<string, Session>();
  const sweep = setInterval(() => {
    const old = Date.now() - 10 * 60_000;
    for (const [token, s] of sessions) if (!s.socket && s.lastSeen < old) sessions.delete(token);
  }, 60_000);
  sweep.unref();
  http.on('close', () => clearInterval(sweep));

  // One handshake per connection. The library checks this too, but only after the asynchronous step below.
  const seen = new WeakSet<object>();
  io.use((socket, next) => {
    if (seen.has(socket.conn)) { socket.conn.close(); return next(new Error('duplicate')); }
    seen.add(socket.conn);
    const a = socket.handshake.auth as Record<string, unknown>;
    if (a.v !== PROTOCOL_VERSION) return next(new Error('version'));
    void opts.auth.authenticate(a.guestToken).then((who) => {
      const known = typeof a.sessionToken === 'string' ? sessions.get(a.sessionToken) : undefined;
      const session: Session = known ?? {
        token: randomBytes(24).toString('base64url'), guestId: who.id, guestToken: who.token,
        name: '', socket: null, room: null, player: null, lastSeen: 0,
      };
      session.name = cleanName(a.name, session.name || undefined);
      sessions.set(session.token, session);
      socket.data.session = session;
      next();
    }, () => next(new Error('auth')));
  });

  io.on('connection', (socket) => {
    const session = socket.data.session;
    // The same tab connecting again replaces its previous, probably dead, connection.
    if (session.socket && session.socket !== socket) {
      const old = session.socket;
      session.socket = null;
      if (session.player?.connected) session.room?.disconnect(session.player);
      old.emit('room:closed', 'This session was opened somewhere else.');
      old.disconnect(true);
    }
    session.socket = socket;
    session.lastSeen = Date.now();
    sessions.set(session.token, session);

    const live = session.room && session.player && manager.rooms.get(session.room.code) === session.room
      && session.room.players.get(session.player.idx) === session.player;
    if (!live) { session.room = null; session.player = null; }
    socket.emit('session', {
      sessionToken: session.token, guestToken: session.guestToken, name: session.name,
      resumeCode: session.room?.code ?? null,
    });

    const sink: Sink = {
      send: (event, ...args) => { socket.emit(event, ...args); },
      // Not socket.volatile: that drops the snapshot whenever an event was sent in the same tick,
      // which is every time a shot lands. Only a connection that has really fallen behind skips one.
      sendVolatile: (event, ...args) => {
        const { writeBuffer } = socket.conn as unknown as { writeBuffer: unknown[] };
        if (writeBuffer.length < 8) socket.emit(event, ...args);
      },
    };

    const control = new Bucket(20, 6);
    const input = new Bucket(120, 70);
    const pings = new Bucket(5, 1);
    let refused = 0;

    /** Wrap a request handler with rate limiting, validation of the callback and error reporting. */
    const reply = <T>(cb: Ack<T>, fn: () => T | string): void => {
      if (typeof cb !== 'function') return;
      if (!control.take()) {
        // Someone hammering on after a hundred refusals is not playing.
        if (++refused > 100) socket.disconnect(true); else cb({ ok: false, error: 'Too many requests. Wait a moment.' });
        return;
      }
      refused = 0;
      try {
        const r = fn();
        if (r instanceof Failure) cb({ ok: false, error: r.message }); else cb({ ok: true, data: r as T });
      } catch (err) {
        if (err instanceof Failure) return cb({ ok: false, error: err.message });
        console.error('[net] request failed', err);
        cb({ ok: false, error: 'Something went wrong on the server.' });
      }
    };

    const leaveRoom = (): void => {
      if (session.room && session.player) {
        session.player.sink = nullSink;
        session.room.leave(session.player);
      }
      session.room = null;
      session.player = null;
    };

    const enter = (room: Room | null | undefined): JoinResult => {
      if (!room) throw new Failure('No room with that code. It may have closed.');
      if (session.room === room && session.player && room.players.get(session.player.idx) === session.player) {
        room.resume(session.player, sink);
        return { room: room.state(session.player), idx: session.player.idx, resumed: true };
      }
      if (room.full) throw new Failure('That room is full.');
      leaveRoom();
      const p = room.join(session.guestId, session.name, sink);
      if (!p) throw new Failure('That room is full.');
      session.room = room;
      session.player = p;
      return { room: room.state(p), idx: p.idx, resumed: false };
    };

    const seat = (): { room: Room; player: Player } => {
      const { room, player } = session;
      if (!room || !player || room.players.get(player.idx) !== player) throw new Failure('You are not in a room.');
      return { room, player };
    };

    socket.on('room:list', (cb) => reply(cb, () => manager.list()));
    socket.on('room:create', (raw, cb) => reply(cb, () => {
      const room = manager.create(sanitizeOptions(raw));
      if (!room) throw new Failure('The server is at capacity. Try joining an existing room.');
      return enter(room);
    }));
    socket.on('room:join', (code, cb) => reply(cb, () => enter(manager.rooms.get(cleanCode(code)))));
    socket.on('room:quick', (cb) => reply(cb, () => {
      const room = manager.quick();
      if (!room) throw new Failure('The server is at capacity. Try again in a minute.');
      return enter(room);
    }));
    socket.on('room:leave', (cb) => reply(cb, () => { leaveRoom(); return null; }));
    socket.on('room:configure', (raw, cb) => reply(cb, () => {
      const { room, player } = seat();
      if (room.hostIdx !== player.idx) throw new Failure('Only the host can change the match settings.');
      const next = sanitizeOptions(raw, room.options);
      if (next.maxPlayers < room.players.size) throw new Failure(`There are already ${room.players.size} players in the room.`);
      room.configure(next);
      return null;
    }));
    socket.on('player:name', (raw, cb) => reply(cb, () => {
      session.name = cleanName(raw);
      if (session.room && session.player) session.room.rename(session.player, session.name);
      return session.name;
    }));
    socket.on('player:team', (team, cb) => reply(cb, () => {
      const { room, player } = seat();
      const t: Team | 'auto' = team === 'attackers' || team === 'defenders' ? team : 'auto';
      const err = room.setTeam(player, t);
      if (err) throw new Failure(err);
      return player.team;
    }));
    socket.on('player:loadout', (raw, cb) => reply(cb, () => {
      const { primary, secondary, ability } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
      if (!isPrimary(primary) || !isSecondary(secondary)) throw new Failure('Unknown weapon.');
      if (!isAbility(ability)) throw new Failure('Unknown ability.');
      const { room, player } = seat();
      room.setLoadout(player, { primary, secondary, ability });
      return null;
    }));
    socket.on('player:deploy', (cb) => reply(cb, () => {
      const { room, player } = seat();
      room.deploy(player);
      return null;
    }));

    socket.on('in', (data) => {
      if (!input.take() || !session.player?.connected) return;
      // socket.io hands binary over as a Buffer, often a window into a larger pool.
      // Copy it out: Buffer.slice() would share that pool.
      const view = data as unknown;
      const bytes = view instanceof ArrayBuffer ? view : view instanceof Uint8Array ? new Uint8Array(view).buffer : null;
      const cmds = bytes && decodeCmds(bytes);
      if (cmds) session.player.enqueue(cmds);
    });

    socket.on('net:ping', (rtt, cb) => {
      if (typeof cb !== 'function' || !pings.take()) return;
      cb();
      const p = session.player;
      if (!p || typeof rtt !== 'number' || !Number.isFinite(rtt) || rtt < 0) return;
      const v = Math.min(999, Math.round(rtt));
      if (Math.abs(v - p.ping) > 3) { p.ping = v; session.room?.markDirty(); }
    });

    socket.on('disconnect', () => {
      session.lastSeen = Date.now();
      if (session.socket !== socket) return;
      session.socket = null;
      if (session.room && session.player) session.room.disconnect(session.player); else sessions.delete(session.token);
    });
  });

  return io;
}

/** An expected problem whose message is safe to show to the player. */
class Failure extends Error {}
