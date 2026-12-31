import { existsSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { GuestAuth } from './auth.ts';
import type { Config } from './config.ts';
import { RoomManager } from './game/manager.ts';
import { attachNet } from './net.ts';
import type { Store } from './store.ts';

export interface App { http: HttpServer; manager: RoomManager; close(): Promise<void> }

export function createApp(config: Config, store: Store, clientDir: string | null): App {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const manager = new RoomManager(config.maxRooms, config.rules);
  manager.onMatchEnd = (r) => {
    store.recordMatch(r).catch((err: Error) => console.error('[db] could not record a match:', err.message));
  };

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
      + "font-src 'self' data:; connect-src 'self' blob: ws: wss:; worker-src 'self' blob:; media-src 'self' blob:; "
      + "object-src 'none'; base-uri 'self'");
    const origin = req.headers.origin;
    if (origin && config.clientOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    next();
  });

  app.get('/healthz', (_req, res) => {
    res.json({
      status: 'ok', uptime: Math.round(process.uptime()), rooms: manager.rooms.size, players: manager.playerCount,
      tickMs: +manager.load.toFixed(3), store: store.kind,
    });
  });

  app.get('/api/leaderboard', (_req, res) => {
    store.leaderboard(15).then(
      (rows) => res.setHeader('Cache-Control', 'public, max-age=10').json(rows),
      (err: Error) => { console.error('[db] leaderboard failed:', err.message); res.status(503).json({ error: 'unavailable' }); });
  });

  if (clientDir && existsSync(path.join(clientDir, 'index.html'))) {
    app.use('/assets', express.static(path.join(clientDir, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(clientDir, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      // Relative to a root, so an install path containing a dot-folder is not mistaken for a hidden file.
      res.sendFile('index.html', { root: clientDir });
    });
  } else {
    app.get('/', (_req, res) => { res.type('text').send('Project Strike game server is running. The client is served separately.'); });
  }

  const http = createServer(app);
  const io = attachNet(http, manager, { auth: new GuestAuth(config.authSecret), clientOrigins: config.clientOrigins });
  manager.start();

  return {
    http, manager,
    async close() {
      manager.stop();
      for (const room of manager.rooms.values()) {
        for (const p of room.players.values()) p.sink.send('room:closed', 'The server is restarting. Rejoin in a moment.');
      }
      await io.close();
      await store.close();
    },
  };
}
