// Shared plumbing for browser tests: a production server, real Chrome sessions and a few helpers.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const CLIENT_DIR = path.join(ROOT, 'e2e', '.client');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(what, fn, ms = 15000, every = 50) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`);
    await sleep(every);
  }
}

function run(cmd, args, env = {}) {
  return new Promise((resolve, reject) => {
    let out = '';
    const c = spawn(process.execPath, [cmd, ...args], { cwd: ROOT, env: { ...process.env, ...env } });
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`${args.join(' ')} failed:\n${out}`))));
  });
}

/** The shipping build plus one global that lets tests read game state. */
export const buildClient = () => run('node_modules/vite/bin/vite.js', ['build', 'apps/client', '--outDir', CLIENT_DIR, '--emptyOutDir', '--logLevel', 'warn'], { VITE_E2E: '1' });
export const buildServer = () => run('apps/server/build.mjs', []);

const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

export async function startServer(env = {}) {
  const port = Number(env.PORT ?? await freePort());
  const child = spawn(process.execPath, ['apps/server/dist/index.js'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'production', AUTH_SECRET: 'only-for-local-browser-tests', CLIENT_DIR, ...env, PORT: String(port) },
  });
  const log = [];
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => log.push(String(d)));
  const url = `http://localhost:${port}`;
  await until('the server to start', () => fetch(`${url}/healthz`).then((r) => r.ok, () => false), 10000);
  return { url, log, stop: () => { child.kill(); } };
}

const CHROMES = [
  process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
];

export async function launch() {
  const executablePath = CHROMES.find((p) => p && existsSync(p));
  if (!executablePath) throw new Error('Chrome was not found. Set CHROME_PATH to a Chrome, Edge or Chromium executable.');
  return puppeteer.launch({
    executablePath, headless: true, defaultViewport: null,
    args: ['--window-size=1280,720', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--enable-unsafe-swiftshader'],
  });
}

/** One person: their own cookies and storage, their own window. */
export async function player(browser, url, name, { width = 1280, height = 720, query = '', settings = {} } = {}) {
  const context = await browser.createBrowserContext();
  await context.overridePermissions(url, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']).catch(() => {});
  const page = await context.newPage();
  await page.setViewport({ width, height });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${name}: ${e.stack ?? e.message ?? e}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()} ${m.location()?.url ?? ''}`); });
  await page.evaluateOnNewDocument((n, s) => { if (!localStorage.getItem('strike.name')) { localStorage.setItem('strike.name', n); localStorage.setItem('strike.settings', JSON.stringify(s)); } }, name, settings);
  await page.goto(url + query, { waitUntil: 'load' });
  const click = async (id) => { const el = await page.waitForSelector(`[data-testid="${id}"]:not(:disabled)`, { visible: true, timeout: 60000 });
    try { await el.click(); } catch (err) {
      const over = await el.evaluate((e) => { const r = e.getBoundingClientRect(), o = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)} covered by <${o?.tagName.toLowerCase()} class="${o?.className}" data-testid="${o?.dataset?.testid ?? ''}"> "${(o?.textContent ?? '').slice(0, 60)}"`; });
      throw new Error(`${name} could not click ${id}: ${err.message} (${over})`);
    }
  };
  const state = () => page.evaluate(() => {
    const { game, useApp, useHud } = window.strike, a = useApp.getState(), h = useHud.getState();
    return {
      screen: a.screen, conn: a.conn, locked: a.locked, idx: a.myIdx, room: a.room, world: a.world, overlay: a.overlay,
      alive: game.alive, x: game.sim.x, y: game.sim.y, z: game.sim.z, yaw: game.cam.yaw, hp: h.hp, armor: h.armor, mag: h.mag, phase: h.phase, seconds: h.seconds, fps: h.fps, ping: h.ping, feed: h.feed, result: h.result, bomb: game.bomb,
      speed: Math.hypot(game.sim.vx, game.sim.vz), primary: game.sim.primary, boost: game.sim.boost, haste: game.sim.haste, power: game.sim.power, powerN: game.sim.powerN, stamina: game.sim.stamina,
      items: game.items, nades: game.nades.size, zone: game.zone, role: h.role, interact: h.interact, corpses: game.corpses.length,
      remotes: [...game.remotes.values()].map((r) => ({ idx: r.idx, x: r.x, y: r.y, z: r.z, yaw: r.yaw, weapon: r.weapon, team: r.team })),
    };
  });
  return { name, page, context, errors, click, state };
}
