// Plays real matches in real browsers: separate Chrome sessions against one production server.
// Every player is a full client driven by keyboard and mouse. Nothing is simulated on the server side.
//   npm run test:e2e              run everything
//   npm run test:e2e -- bomb      run only the scenarios whose name contains "bomb"
//   SHOTS=folder npm run test:e2e also save screenshots there
import path from 'node:path';
import { buildClient, buildServer, launch, player, sleep, startServer, until } from './harness.mjs';

const PHASE = { warmup: 0, freeze: 2, live: 3, planted: 4, roundEnd: 5, matchEnd: 6 };
const t0 = Date.now();
const results = [];
const only = process.argv[2] ?? '';
const say = (who, text) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s  ${who.padEnd(10)} ${text}`);

/* ---------------- Driving a player ---------------- */

/** Installs a pathfinder and an aiming helper in the page. They only turn the view; keys come from Puppeteer. */
function pilot() {
  const { game, input, useHud } = window.strike;
  // Lowest health this player has seen on their own screen while standing.
  window.low = 100;
  useHud.subscribe((s) => { if (s.alive && s.hp < window.low) window.low = s.hp; });
  const CELL = 0.4;
  const free = (x, z) => !game.map.move.overlaps(x - 0.37, 0.5, z - 0.37, x + 0.37, 1.75, z + 0.37);
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const nav = { path: null, i: 0, aim: -1, turn: null };
  window.nav = nav;
  window.goTo = (gx, gz) => {
    const { x: hw, z: hd } = game.map.def.size, w = Math.ceil((hw * 2) / CELL), d = Math.ceil((hd * 2) / CELL);
    const id = (x, z) => Math.floor((z + hd) / CELL) * w + Math.floor((x + hw) / CELL), pos = (n) => [((n % w) + 0.5) * CELL - hw, (Math.floor(n / w) + 0.5) * CELL - hd];
    const open = new Map(), ok = (n) => { let v = open.get(n); if (v === undefined) { const [x, z] = pos(n); v = free(x, z); open.set(n, v); } return v; };
    let goal = id(gx, gz), best = 1e9;
    for (let n = 0; n < w * d; n++) { const [x, z] = pos(n), e = Math.hypot(x - gx, z - gz); if (e < 2 && e < best && ok(n)) { best = e; goal = n; } }
    const start = id(game.sim.x, game.sim.z), from = new Map([[start, -1]]);
    let edge = [start];
    while (edge.length && !from.has(goal)) {
      const next = [];
      for (const n of edge) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const m = n + dx + dz * w;
        if (from.has(m) || m < 0 || m >= w * d || !ok(m) || !ok(n + dx) || !ok(n + dz * w)) continue;
        from.set(m, n); next.push(m);
      }
      edge = next;
    }
    if (!from.has(goal)) throw new Error(`No way on foot to ${gx}, ${gz}`);
    const p = []; for (let n = goal; n !== -1; n = from.get(n)) p.push(pos(n));
    nav.path = p.reverse(); nav.i = 0; nav.aim = -1;
    return p.length;
  };
  window.sees = (idx) => { const r = game.remotes.get(idx), c = game.cam; return !!r && Math.hypot(r.x - c.x, r.z - c.z) < 24 && game.map.rays.clear({ x: c.x, y: c.y, z: c.z }, { x: r.x, y: r.y + 1.2, z: r.z }); };
  setInterval(() => {
    const s = game.sim;
    if (nav.aim >= 0) {
      const r = game.remotes.get(nav.aim), c = game.cam;
      if (!r) return;
      input.yaw = Math.atan2(-(r.x - c.x), -(r.z - c.z)) - s.punchYaw;
      input.pitch = Math.atan2(r.y + 1.25 - c.y, Math.hypot(r.x - c.x, r.z - c.z)) - s.punchPitch;
    } else if (nav.path) {
      while (nav.i < nav.path.length - 1 && Math.hypot(nav.path[nav.i][0] - s.x, nav.path[nav.i][1] - s.z) < 0.55) nav.i++;
      const [x, z] = nav.path[nav.i];
      if (nav.i === nav.path.length - 1 && Math.hypot(x - s.x, z - s.z) < 0.5) { nav.path = null; return; }
      input.yaw += Math.max(-0.5, Math.min(0.5, wrap(Math.atan2(-(x - s.x), -(z - s.z)) - input.yaw))); input.pitch = 0;
    }
  }, 12);
}

const key = (p, k, down) => p.page.keyboard[down ? 'down' : 'up'](k);

async function walk(p, x, z, stop = () => false, ms = 30000) {
  await p.page.evaluate((x, z) => { window.goTo(x, z); }, x, z);
  await key(p, 'w', true);
  try { await until(`${p.name} to walk to ${x}, ${z}`, async () => (await stop()) || !(await p.page.evaluate(() => window.nav.path)), ms, 60); } finally { await key(p, 'w', false); }
  await p.page.evaluate(() => { window.nav.path = null; });
}

/** Hold W and confirm, on somebody else's screen, that the player really moves. */
async function moves(p, watcher, what) {
  const { idx } = await p.state(), seen = async () => (await watcher.state()).remotes.find((r) => r.idx === idx);
  const from = await until(`${watcher.name} to see ${p.name}`, seen, 8000);
  await key(p, 'w', true);
  // Straight ahead may be a wall, so keep turning.
  try { await until(`${p.name} to move ${what}`, async () => { await p.page.evaluate(() => { window.strike.input.yaw += 0.5; }); const r = await seen(); return r && !near(r, from, 1); }, 6000, 120); } finally { await key(p, 'w', false); }
}

/** Walk until the target is in sight, then fire until it goes down. */
async function hunt(p, target) {
  const idx = (await target.state()).idx, before = await target.state();
  const sees = () => p.page.evaluate((i) => window.sees(i), idx);
  if (!(await sees())) await walk(p, before.x, before.z, sees);
  await sleep(250);
  await p.page.evaluate((i) => { window.nav.aim = i; }, idx);
  await sleep(150);
  await target.page.evaluate(() => { window.low = 100; });
  await p.page.mouse.down();
  try {
    await until(`${p.name} to eliminate ${target.name}`, async () => !(await target.state()).alive, 9000, 30);
  } finally { await p.page.mouse.up(); await p.page.evaluate(() => { window.nav.aim = -1; }); }
  return target.page.evaluate(() => window.low);
}

async function holdUse(p, done, ms) {
  await key(p, 'e', true);
  try { await until(`${p.name} to finish with E held`, done, ms); } finally { await key(p, 'e', false); }
}

const assert = (ok, what) => { if (!ok) throw new Error(`Expected: ${what}`); };
const near = (a, b, d) => Math.hypot(a.x - b.x, a.z - b.z) < d;
const entry = (s, idx) => s.room.players.find((p) => p.idx === idx);
const phase = (p, ...want) => until(`${p.name} to reach phase ${want}`, async () => want.includes((await p.state()).phase), 25000);
const shot = (p, name) => (process.env.SHOTS ? p.page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }) : null);

// The longest scenario starts first; the others join once its map is loaded, so loads do not pile up.
let free; const quiet = new Promise((r) => { free = r; });

const small = { width: 800, height: 450, settings: { quality: 'low' } };
let browser;

async function createRoom(p, { mode, isPrivate = true, rounds, map }) {
  await p.click('create');
  const pick = (text) => p.page.evaluate((t) => { [...document.querySelectorAll('label')].find((l) => l.textContent.includes(t)).querySelector('input').click(); }, text);
  if (mode) await pick(mode);
  if (map) await pick(map);
  if (rounds) await p.page.evaluate((r) => { [...document.querySelectorAll('fieldset')].find((f) => f.textContent.startsWith('Rounds to win')).querySelectorAll('label').forEach((l) => { if (l.textContent === r) l.querySelector('input').click(); }); }, String(rounds));
  if (!isPrivate) await pick('Private');
  await p.click('create-submit');
  return p.page.waitForSelector('[data-testid="room-code"]').then((e) => e.evaluate((n) => n.textContent));
}

async function enter(...players) {
  for (const p of players) {
    await p.click('deploy');
    await until(`${p.name} to control the view`, async () => (await p.state()).locked);
    await p.page.evaluate(pilot);
  }
}

/* ---------------- Scenarios ---------------- */

// Short phases keep the run quick. The fuse is short only where the charge is meant to go off.
const TIMES = { COUNTDOWN_SECONDS: '1', FREEZE_SECONDS: '1', ROUND_END_SECONDS: '1.5', MATCH_END_SECONDS: '4' };
const FUSE = { 'full bomb match': '11' };

const scenarios = {
  async 'full bomb match'(log, join) {
    const a = await join('Marlow');
    const code = await createRoom(a, { mode: 'Classic Bomb', rounds: 3 });
    log(`private room ${code} created`);
    const b = await join('Quinn', `?room=${code}`);
    await b.click('join-invite');
    await b.page.waitForSelector('[data-testid="room-code"]');
    let [sa, sb] = [await until('both in the roster', async () => { const s = await a.state(); return s.room.players.length === 2 && s; }), await b.state()];
    assert(sb.room.code === code, 'the invite link leads to the same room');
    assert(entry(sa, sa.idx).team !== entry(sa, sb.idx).team, 'the two players start on opposite teams');
    await enter(a, b);
    await phase(a, PHASE.live);
    log('joined by invite link, both in the 3D world, round 1 live');
    free();

    // Each client sees the other where the other really is, standing and moving.
    const synced = async () => { const [x, y] = await Promise.all([a.state(), b.state()]); return x.remotes[0] && y.remotes[0] && near(x.remotes[0], y, 0.3) && near(y.remotes[0], x, 0.3); };
    await until('positions to match', synced);
    const start = await b.state();
    await key(b, 'w', true); await sleep(900); await key(b, 'w', false);
    await until('movement to match', synced);
    assert(!near(start, await b.state(), 2), 'the player moved');
    const yaw = (await a.state()).yaw;
    await a.page.mouse.move(400, 200); await a.page.mouse.move(520, 200, { steps: 6 });
    await until('mouse look', async () => Math.abs((await a.state()).yaw - yaw) > 0.05, 3000);
    await until('aim to reach the other client', async () => { const [x, y] = await Promise.all([a.state(), b.state()]); return Math.abs(Math.sin((y.remotes[0].yaw - x.yaw) / 2)) < 0.02; }, 4000);
    log('movement and aim agree on both screens');

    const score = async (want) => {
      for (const p of [a, b]) await until(`${p.name} to show the score ${want}`, async () => { const s = await p.state(); const mine = entry(s, sa.idx).team; return (mine === 'attackers' ? [s.room.scoreAttackers, s.room.scoreDefenders] : [s.room.scoreDefenders, s.room.scoreAttackers]).join('-') === want; }, 6000);
      log(`score ${want} on both screens`);
    };
    const low = await hunt(a, b);
    const line = (s) => s.feed.find((f) => f.killer === 'Marlow' && f.victim === 'Quinn');
    for (const p of [a, b]) await until(`${p.name} to show the kill`, async () => line(await p.state()), 3000);
    // One round to the head is enough on its own; anything else takes several.
    const { head } = line(await a.state());
    assert(head || low < 100, 'health to drop shot by shot before the kill');
    log(`Marlow eliminated Quinn (${head ? 'headshot, ' : ''}last health seen: ${low})`);
    await sleep(500); await shot(b, 'e2e-death'); await shot(a, 'e2e-kill');
    await score('1-0');

    await phase(a, PHASE.freeze); await phase(a, PHASE.live);
    sa = await a.state();
    const attacker = entry(sa, sa.idx).team === 'attackers' ? a : b;
    await until('the charge to be handed out', async () => (await attacker.state()).bomb.carrier === (await attacker.state()).idx, 3000);
    const site = await attacker.page.evaluate(() => { const z = window.strike.game.map.def.sites.B; return [(z.x0 + z.x1) / 2, (z.z0 + z.z1) / 2]; });
    await walk(attacker, ...site);
    await holdUse(attacker, async () => (await attacker.state()).phase === PHASE.planted, 6000);
    await phase(b, PHASE.planted); await phase(a, PHASE.planted);
    log('charge planted, seen by both');
    const away = await attacker.page.evaluate(() => { const s = window.strike.game.map.def.spawns.attackers[0]; return [s.x, s.z]; });
    await walk(attacker, ...away, async () => (await attacker.state()).phase !== PHASE.planted);
    await phase(a, PHASE.roundEnd);
    await score(attacker === a ? '2-0' : '1-1');

    await phase(a, PHASE.freeze); await phase(a, PHASE.live);
    await hunt(b, a);
    await score(attacker === a ? '2-1' : '1-2');
    for (let i = 0; i < 2 && (await a.state()).phase !== PHASE.matchEnd; i++) {
      await phase(a, PHASE.freeze); await phase(a, PHASE.live);
      await hunt(a, b);
      await phase(a, PHASE.roundEnd, PHASE.matchEnd); await sleep(200);
      if (Math.max((await a.state()).room.scoreAttackers, (await a.state()).room.scoreDefenders) === 3) await phase(a, PHASE.matchEnd);
    }
    await Promise.all([a, b].map((p) => p.page.waitForSelector('[data-testid="results"]', { timeout: 8000 })));
    const titles = await Promise.all([a, b].map((p) => p.page.$eval('[data-testid="results"] h1', (e) => e.textContent)));
    assert(titles.join() === 'Victory,Defeat', `the right results, got ${titles}`);
    await sleep(400); await shot(a, 'e2e-results');
    log('match won 3 rounds, results shown to both');
    await until('the next match', async () => { const s = await b.state(); return s.phase !== PHASE.matchEnd && !s.result && s.room.scoreAttackers + s.room.scoreDefenders === 0; }, 15000);
    log('a new match starts by itself');
    return [a, b];
  },

  async 'deathmatch and reconnect'(log, join) {
    const a = await join('Ada');
    const code = await createRoom(a, { mode: 'Deathmatch', isPrivate: false, map: 'Desert' });
    const b = await join('Brook'), c = await join('Cleo');
    await b.click('join'); await b.page.type('[data-testid="code"]', code.toLowerCase()); await b.click('join-submit');
    await c.click('browse');
    await until('the public room to be listed', () => c.page.evaluate((n) => { const row = [...document.querySelectorAll('[data-testid="rooms"] li')].find((l) => l.textContent.includes(n)); row?.querySelector('button').click(); return !!row; }, "Ada's room"));
    await enter(a, b, c);
    await phase(a, PHASE.live);
    await until('three players to see each other', async () => (await Promise.all([a, b, c].map((p) => p.state()))).every((s) => s.remotes.length === 2));
    log(`three players in room ${code}: by code, from the room list and as host`);
    await hunt(a, b);
    const ib = (await b.state()).idx, ia = (await a.state()).idx;
    for (const p of [a, b, c]) await until(`${p.name} to count the kill`, async () => { const s = await p.state(); return entry(s, ia).kills === 1 && entry(s, ib).deaths === 1; }, 4000);
    const at = await b.state();
    await until('Brook to respawn', async () => (await b.state()).alive, 6000);
    log(`kill counted on all three screens, victim respawned ${near(at, await b.state(), 1) ? 'nearby' : 'elsewhere'}`);

    await a.page.reload({ waitUntil: 'load' });
    await until('Ada to be back', async () => { const s = await a.state().catch(() => null); return s?.screen === 'playing' && s.idx === ia && s.world.map === 'desert' && s.alive; }, 20000);
    const back = await a.state();
    assert(back.room.code === code && entry(back, ia).kills === 1, 'the same seat and score after a reload');
    await until('the others to see Ada again', async () => (await c.state()).remotes.some((r) => r.idx === ia), 6000);
    log('page reloaded: same seat, same score, visible again');

    // A dropped network: frozen, then resumed without leaving the room.
    await b.page.setOfflineMode(true);
    await b.page.evaluate(() => window.strike.drop());
    await until('Brook to notice', async () => (await b.state()).conn === 'lost', 6000);
    await b.page.setOfflineMode(false);
    await until('Brook to recover', async () => { const s = await b.state(); return s.conn === 'online' && s.alive && s.idx === ib; }, 12000);
    await moves(b, c, 'after reconnecting');
    log('connection dropped, recovered, and the player moves on');

    await c.page.keyboard.press('Escape'); await c.page.evaluate(() => document.exitPointerLock());
    await c.click('pause-leave');
    await until('Cleo to leave the roster', async () => (await a.state()).room.players.length === 2);
    await c.page.waitForSelector('[data-testid="play"], [data-testid="join-invite"]');
    log('leaving works and the roster updates');

    // The host picks another map from the pause menu while everyone is playing.
    await a.click('click-to-play'); // Reloading the page let go of the mouse.
    await until('Ada to control the view again', async () => (await a.state()).locked);
    await a.page.evaluate(() => document.exitPointerLock());
    await a.click('pause-match');
    await a.page.evaluate(() => { [...document.querySelectorAll('label')].find((l) => l.textContent.includes('Industrial')).querySelector('input').click(); });
    await a.click('save-match');
    for (const p of [a, b]) await until(`${p.name} to be back in the lobby`, async () => { const s = await p.state(); return s.screen === 'lobby' && s.room.map === 'industrial'; }, 5000);
    await enter(a, b);
    await phase(b, PHASE.live);
    await moves(b, a, 'on the new map'); await moves(a, b, 'on the new map');
    log('host changed the map mid-match, both play on');
    return [a, b, c];
  },

  async 'defuse on the desert map'(log, join) {
    const a = await join('Rowan');
    const code = await createRoom(a, { mode: 'Classic Bomb', map: 'Desert', rounds: 3 });
    const b = await join('Sage');
    await b.click('join'); await b.page.type('[data-testid="code"]', code); await b.click('join-submit');
    await enter(a, b);
    await phase(a, PHASE.live);
    const s = await a.state(), atk = entry(s, s.idx).team === 'attackers' ? a : b, def = atk === a ? b : a;
    const site = await atk.page.evaluate(() => { const z = window.strike.game.map.def.sites.A; return [(z.x0 + z.x1) / 2, (z.z0 + z.z1) / 2]; });
    // The defender waits close by so both walks happen at once.
    const guard = walk(def, site[0] + 9, site[1] + 3).catch(() => {});
    await walk(atk, ...site);
    await holdUse(atk, async () => (await atk.state()).phase === PHASE.planted, 6000);
    await guard;
    const bomb = (await def.state()).bomb;
    await walk(def, bomb.x, bomb.z, async () => near(await def.state(), bomb, 1.3));
    log(`charge planted, defender reached it with ${(await def.state()).seconds} s on the clock`);
    await holdUse(def, async () => (await def.state()).phase !== PHASE.planted, 9000);
    for (const p of [a, b]) await until(`${p.name} to see the defenders score`, async () => (await p.state()).room.scoreDefenders === 1, 4000);
    log('charge defused, defenders score on both screens');
    return [a, b];
  },
};

/* ---------------- Run ---------------- */

await Promise.all([buildClient(), buildServer()]);
say('setup', 'production build ready');
const servers = [];
browser = await launch();

try {
  await Promise.all(Object.entries(scenarios).filter(([n]) => n.includes(only)).map(async ([name, run]) => {
    const tag = name.split(' ')[0] === 'full' ? 'bomb' : name.split(' ')[0];
    try {
      if (tag === 'bomb') setTimeout(free, 30000); else if ('full bomb match'.includes(only)) await quiet;
      const server = await startServer({ ...TIMES, ...(FUSE[name] ? { BOMB_SECONDS: FUSE[name] } : {}) });
      servers.push(server);
      const people = await run((t) => say(tag, t), (who, query) => player(browser, server.url, who, { ...small, query }));
      const errors = [...new Set(people.flatMap((p) => p.errors))].filter((e) => !/ERR_INTERNET_DISCONNECTED|WebSocket/.test(e));
      if (errors.length) throw new Error(`Browser console errors:\n${errors.slice(0, 5).join('\n')}`);
      results.push([name, true]);
      await Promise.all(people.map((p) => p.context.close()));
    } catch (err) { results.push([name, false]); say(tag, `FAILED: ${err.message}`); }
  }));
  for (const s of servers) if (!(await fetch(`${s.url}/healthz`)).ok) throw new Error('A server is no longer healthy');
} finally { await browser.close(); servers.forEach((s) => s.stop()); }
for (const [name, ok] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
process.exitCode = results.length && results.every(([, ok]) => ok) ? 0 : 1;
