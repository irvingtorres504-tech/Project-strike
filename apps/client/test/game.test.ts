import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ABILITIES, ABILITY_ORDER, BombState, Btn, CollisionWorld, createSim, decodeCmds, encodeSnapshot, launch, loadMap, NADE_ORDER, NADES, Phase, PLAYER_COLORS, POWER_ORDER, SMOKE, stepProjectile, STREAK_KILLS, weaponIndex,
  type BombSnap, type CloudItem, type GameEvent, type PlayerSim, type RemoteSnap, type Role, type RoomState, type RosterEntry, type SelfSnap, type Vec3, type WorldItems, type ZoneSnap,
} from '@strike/shared';

vi.hoisted(() => {
  const define = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); };
  define('localStorage', { getItem: () => null, setItem: () => {} });
  define('document', { pointerLockElement: null });
  define('location', { search: '' });
  define('innerHeight', 720);
});
const sounds = vi.hoisted(() => [] as { name: string; at?: { x: number; z: number } }[]);
vi.mock('../src/audio/engine.ts', () => ({ audio: { play: (name: string, o?: { at?: { x: number; z: number } }) => { sounds.push({ name, at: o?.at }); }, setAmbient: () => {}, setListener: () => {} } }));

const { game } = await import('../src/game/game.ts');
const { input } = await import('../src/game/input.ts');
const { setApp } = await import('../src/state/app.ts');
const { live, useHud } = await import('../src/state/hud.ts');
const { useSettings } = await import('../src/state/settings.ts');
const { SOUNDS } = await import('../src/audio/synth.ts');
const { clouded, fogAt } = await import('../src/game/clouds.ts');

const player = (idx: number, team: 'attackers' | 'defenders' | 'none', kills: number, o: Partial<RosterEntry> = {}): RosterEntry => ({
  idx, name: `P${idx}`, team, kills, deaths: 0, assists: 0, damage: 0, headshots: 0, ping: 0, connected: true, deployed: true, alive: false, role: null, score: 0, ...o,
});
const room = (o: Partial<RoomState>): RoomState => ({
  name: 'R', isPrivate: true, map: 'industrial', mode: 'bomb', maxPlayers: 4, roundsToWin: 3, dmMinutes: 3, hotspotGoal: 150,
  code: 'ABCDE', hostIdx: 0, scoreAttackers: 1, scoreDefenders: 3, round: 4, goal: 3, phase: Phase.MatchEnd,
  players: [player(0, 'attackers', 1), player(1, 'defenders', 3)], ...o,
});
const NO_BOMB: BombSnap = { state: BombState.None, carrier: 255, x: 0, y: 0, z: 0, timer: 0, progress: 0, actor: 255 };
const snapshot = (tick: number, phase: Phase): void => game.onSnapshot(encodeSnapshot({ tick, ack: 0, phase, timeLeft: 100, self: null, others: [], bomb: NO_BOMB, zone: null }));
const frame = (): void => game.update(1 / 60);
const enter = (o: Partial<RoomState>): void => { setApp({ room: room(o), myIdx: 0, screen: 'playing' }); game.enterRoom('industrial', 0); game.begin(); };

const el = {} as HTMLElement;
const seconds = (s: number): void => { for (let i = 0; i < Math.round(s * 60); i++) frame(); };
const press = (o: { held?: number; tap?: number }): void => { Object.assign(input, o); };
/** Another player standing somewhere. */
const other = (idx: number, at: Partial<RemoteSnap>): RemoteSnap => ({
  idx, alive: true, grounded: true, ads: false, reloading: false, using: false, shielded: false, sprinting: false, cloaked: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, crouch: 0, weapon: 0, hp: 255, ...at,
});
/** Our own character alive at the attackers' first spawn. */
function alive(tick: number, o: {
  sim?: Partial<PlayerSim>; self?: Partial<SelfSnap>; primary?: 'rifle' | 'sniper' | 'carbine'; spawnId?: number; bomb?: Partial<BombSnap>; others?: RemoteSnap[]; phase?: Phase; zone?: ZoneSnap;
} = {}): void {
  const at = loadMap('industrial').def.spawns.attackers[0]!;
  game.onSnapshot(encodeSnapshot({
    // The server has seen everything we did so far.
    tick, ack: (game as unknown as { seq: number }).seq, phase: o.phase ?? Phase.Live, timeLeft: 100, others: o.others ?? [], bomb: { ...NO_BOMB, ...o.bomb }, zone: o.zone ?? null,
    self: {
      alive: true, shielded: false, spawnId: o.spawnId ?? 1, spawnYaw: 1, hp: 100, armor: 100, overshield: 0, cloak: 0, respawn: 0, ...o.self,
      sim: { ...createSim(o.primary), x: at.x, y: at.y, z: at.z, ...o.sim },
    },
  }));
  Object.assign(document, { pointerLockElement: el });
  Object.assign(input, { element: el, held: 0, tap: 0 });
}

describe('reconnecting', () => {
  it('never reuses input numbers and keeps the view within the same life', () => {
    enter({ phase: Phase.Live });
    const sent: number[] = [];
    game.sendInput = (p) => { sent.push(...decodeCmds(p)!.map((c) => c.seq)); };
    alive(300); seconds(1);
    expect(input.yaw).toBe(1);
    input.yaw = 2.5; input.pitch = -0.2;
    // The same seat again after a dropped connection, then a new map chosen by the host.
    game.enterRoom('industrial', 0, true); game.begin();
    alive(400); seconds(0.5);
    expect([input.yaw, input.pitch]).toEqual([2.5, -0.2]);
    game.enterRoom('industrial', 0); game.begin();
    alive(500); seconds(0.5);
    expect(input.yaw).toBe(1);
    expect(sent.length).toBeGreaterThan(100);
    expect(sent.every((s, i) => i === 0 || s > sent[i - 1]!)).toBe(true);
    game.sendInput = () => {};
  });
});

describe('sounds and notices', () => {
  const played = (name: string) => sounds.filter((s) => s.name === name);
  beforeEach(() => { enter({ phase: Phase.Live }); sounds.length = 0; });

  it('reload sounds stop when the reload is cut short', () => {
    alive(300, { sim: { mag: [3, 13] } });
    press({ tap: Btn.Reload }); seconds(0.5);
    expect(played('mag_out')).toHaveLength(1);
    press({ tap: Btn.Slot2 }); seconds(3);
    expect(played('mag_in')).toHaveLength(0);
    press({ tap: Btn.Slot1 }); seconds(1);
    press({ tap: Btn.Reload }); seconds(3);
    expect([played('mag_in').length, played('bolt').length, game.sim.mag[0]]).toEqual([1, 1, 30]);
  });

  it('planting is heard from the planter, although defenders are not told where the charge is', () => {
    const planter = other(1, { using: true, x: 25, z: -14 });
    alive(300, { others: [planter], bomb: { state: BombState.Carried, progress: 0.4, actor: 1 } });
    seconds(0.2);
    expect(played('bomb_key').length).toBeGreaterThan(0);
    for (const s of played('bomb_key')) expect(s.at).toMatchObject({ x: 25, z: -14 });
  });

  it('a notice disappears even if nobody could see it', () => {
    vi.useFakeTimers();
    game.onEvents([{ k: 'bombDropped' }]);
    expect(useHud.getState().notice).toBe('The charge was dropped');
    vi.advanceTimersByTime(3600);
    expect(useHud.getState().notice).toBe('');
    vi.useRealTimers();
  });
});

describe('mouse', () => {
  it('only filters absurd jumps while the pointer is being captured', () => {
    enter({ phase: Phase.Live }); alive(300);
    const move = (x: number): number => { const y = input.yaw; (input as unknown as { move(e: unknown): void }).move({ movementX: x, movementY: 0 }); return input.yaw - y; };
    Object.assign(input, { capturedAt: performance.now() });
    expect(move(900)).toBe(0);
    expect(move(90)).not.toBe(0);
    Object.assign(input, { capturedAt: performance.now() - 500 });
    expect(move(900)).toBeCloseTo(move(90) * 10, 5);
  });
});

describe('match results', () => {
  const result = () => useHud.getState().result;
  beforeEach(() => enter({}));

  it('stay up when frames are drawn between the event and the first snapshot of the end phase', () => {
    snapshot(300, Phase.RoundEnd); frame();
    game.onEvents([{ k: 'matchEnd', winner: 'defenders', winnerIdx: 255 }]);
    frame(); frame();
    expect(result()).toEqual({ winner: 'defenders', winnerIdx: 255 });
    snapshot(303, Phase.MatchEnd); frame();
    expect(result()).toEqual({ winner: 'defenders', winnerIdx: 255 });
  });

  it('go away when the next warm-up starts', () => {
    game.onEvents([{ k: 'matchEnd', winner: 'defenders', winnerIdx: 255 }]);
    snapshot(303, Phase.MatchEnd); frame();
    snapshot(600, Phase.Warmup); frame();
    expect(result()).toBeNull();
  });

  it('are worked out from the scores for someone who reconnects while they are up', () => {
    snapshot(303, Phase.MatchEnd); frame();
    expect(result()).toEqual({ winner: 'defenders', winnerIdx: 255 });
    enter({ mode: 'deathmatch', players: [player(0, 'none', 2), player(1, 'none', 9)] });
    snapshot(303, Phase.MatchEnd); frame();
    expect(result()).toEqual({ winner: 'none', winnerIdx: 1 });
  });
});

describe('reload key', () => {
  /** Holding a sniper rifle that has just fired and has `mag` rounds left. */
  const holding = (mag: number, cooldown: number): void => { enter({ phase: Phase.Live }); alive(300, { primary: 'sniper', sim: { cooldown, mag: [mag, 13] } }); };
  const tap = (bit: number): void => press({ tap: bit });

  it('works when tapped while the last shot is still cycling', () => {
    holding(3, 1.4); tap(Btn.Reload); seconds(0.1);
    expect(game.sim.reload).toBe(0);
    seconds(1.5);
    expect(game.sim.reload).toBeGreaterThan(0);
  });

  it('is forgotten after switching weapons, and ignored with a full magazine', () => {
    holding(3, 1.4); tap(Btn.Reload); seconds(0.1); tap(Btn.Slot2); seconds(0.2); tap(Btn.Slot1); seconds(1.5);
    expect(game.sim.slot).toBe(0);
    expect(game.sim.reload).toBe(0);
    holding(5, 1.4); tap(Btn.Reload); seconds(1.6);
    expect(game.sim.reload).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Grenades, abilities, things on the ground, Hotspot and Impostor     */
/* ------------------------------------------------------------------ */

const map = loadMap('industrial'), spawn = map.def.spawns.attackers[0]!;
const played = (name: string) => sounds.filter((s) => s.name === name);
const hud = () => useHud.getState();
const emit = (...events: GameEvent[]): void => game.onEvents(events);
/** Frames with the clock of the page moving along, for everything that follows the server's ticks. */
const pass = (s: number): void => { for (let i = 0; i < Math.round(s * 60); i++) { vi.advanceTimersByTime(1000 / 60); frame(); } };
const world = (o: Partial<WorldItems>): GameEvent => ({ k: 'world', items: { guns: [], crates: [], clouds: [], bodies: [], ...o } });
/** A direction with at least 14 m of open ground in front of the spawn. */
const open = Array.from({ length: 64 }, (_, i) => (i / 64) * Math.PI * 2).find((yaw) => {
  const eye = { x: spawn.x, y: spawn.y + 1.64, z: spawn.z };
  return [-0.06, 0, 0.06].every((d) => map.rays.raycast(eye, { x: -Math.sin(yaw + d), y: 0, z: -Math.cos(yaw + d) }, 14) === null);
})!;
const ahead = (d: number): Vec3 => ({ x: spawn.x - Math.sin(open) * d, y: spawn.y, z: spawn.z - Math.cos(open) * d });

/** Start in a mode with our character alive and looking at open ground, and the clock under control. */
function play(o: Partial<RoomState>, a: Parameters<typeof alive>[1] = {}): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  enter({ phase: Phase.Live, ...o });
  alive(300, a); input.yaw = open; input.pitch = 0; frame();
  sounds.length = 0; game.fx.length = 0;
}
afterEach(() => { vi.useRealTimers(); });

describe('grenades', () => {
  const nade = (id: number, p: number, seq: number, t: number, o: Vec3, v: Vec3, n: 'frag' | 'flash' | 'smoke' = 'frag'): GameEvent => ({ k: 'nade', id, n, p, seq, t, o: [o.x, o.y, o.z], v: [v.x, v.y, v.z] });
  const flight = () => { const p = launch({ x: spawn.x, y: spawn.y + 1.64, z: spawn.z }, open, 0, 0, 0); return { p, o: { x: p.x, y: p.y, z: p.z }, v: { x: p.vx, y: p.vy, z: p.vz } }; };
  /** Throw, and return the number of the command that let go. */
  function toss(): number {
    press({ tap: Btn.Nade });
    for (let i = 0; i < 40 && game.nades.size === 0; i++) pass(1 / 60);
    return -[...game.nades.keys()][0]!;
  }

  it('our own appears as it leaves the hand, and the announcement does not add a second one', () => {
    play({});
    const seq = toss(), kept = [...game.nades.values()][0]!, { o, v } = flight();
    expect(seq).toBeGreaterThan(0);
    expect(game.nades.size).toBe(1);
    expect([played('nade_pin').length, played('nade_throw').length]).toEqual([1, 1]);
    expect(game.sim.nades).toEqual([0, 1, 1]);
    pass(0.1);
    const before = { x: kept.x, y: kept.y, z: kept.z };
    emit(nade(7, 0, seq, game.serverTick, o, v));
    expect([...game.nades.keys()]).toEqual([7]);
    expect(game.nades.get(7)).toBe(kept);
    pass(1 / 60);
    // It flies on from where it was seen.
    expect(Math.hypot(kept.x - before.x, kept.y - before.y, kept.z - before.z)).toBeLessThan(0.6);
    expect(played('nade_throw')).toHaveLength(1);
    pass(1);
    expect(kept.spin).toBeGreaterThan(3);
    expect(played('nade_bounce').length).toBeGreaterThan(0);
    emit({ k: 'boom', id: 7, n: 'frag', at: [kept.x, kept.y, kept.z] });
    expect(game.nades.size).toBe(0);
    expect(game.fx.find((f) => f.t === 'blast')).toMatchObject({ size: 1 });
    expect(played('frag')).toHaveLength(1);
  });

  it('our own ends its flight when the server says so, not earlier', () => {
    play({});
    const seq = toss(), { p, o, v } = flight();
    for (let i = 0; i < NADES.frag.fuse * 60; i++) stepProjectile(map.move, p);
    pass(0.2);
    emit(nade(7, 0, seq, game.serverTick, o, v)); pass(NADES.frag.fuse);
    const seen = game.nades.get(7)!;
    expect(Math.hypot(seen.x - p.x, seen.y - p.y, seen.z - p.z)).toBeLessThan(0.1);
  });

  it('is recognised even if the server let go on another command', () => {
    play({});
    const seq = toss(), { o, v } = flight();
    emit(nade(8, 0, seq + 3, game.serverTick, o, v));
    expect([...game.nades.keys()]).toEqual([8]);
  });

  it('is replaced if the server threw another kind', () => {
    play({});
    const seq = toss(), { o, v } = flight();
    emit(nade(8, 0, seq, game.serverTick, o, v, 'smoke'));
    expect([...game.nades.values()].map((n) => `${n.id} ${n.kind}`)).toEqual(['8 smoke']);
  });

  it('is not thrown twice when a correction takes the hand back', () => {
    play({});
    press({ tap: Btn.Nade }); pass(0.2);
    expect(game.nades.size).toBe(0);
    const { throwT } = game.sim;
    pass(0.1);
    expect(game.nades.size).toBe(1);
    alive(321, { sim: { throwT } }); pass(0.2);
    expect(game.nades.size).toBe(1);
    expect(played('nade_throw')).toHaveLength(1);
  });

  it('that the server never heard of is forgotten, at the latest when we die', () => {
    play({});
    toss(); pass(1.6);
    expect(game.nades.size).toBe(0);
    alive(420, { spawnId: 2 }); toss();
    expect(game.nades.size).toBe(1);
    emit({ k: 'kill', killer: 1, victim: 0, assist: 255, w: 'rifle', head: false, dx: 0, dz: 0 });
    expect(game.nades.size).toBe(0);
  });

  it('of others start from the announcement, moved on by the time already gone, and go the same way', () => {
    play({});
    const { p, o, v } = flight(), late = Math.round(game.serverTick) - 20;
    emit(nade(9, 1, 55, late, o, v));
    for (let i = 0; i < 20; i++) stepProjectile(map.move, p);
    const seen = game.nades.get(9)!;
    expect(Math.hypot(seen.x - p.x, seen.y - p.y, seen.z - p.z)).toBeLessThan(0.02);
    expect(played('nade_throw')[0]!.at).toMatchObject({ x: o.x, z: o.z });
    pass(0.5);
    for (let i = 0; i < 30; i++) stepProjectile(map.move, p);
    expect(Math.hypot(seen.x - p.x, seen.y - p.y, seen.z - p.z)).toBeLessThan(0.5);
    // Someone we have never heard of can throw as well.
    emit(nade(10, 77, 1, late, o, v, 'smoke'));
    expect(game.nades.size).toBe(2);
    emit({ k: 'boom', id: 10, n: 'smoke', at: [0, 0, 0] }, { k: 'boom', id: 999, n: 'flash', at: [0, 0, 0] });
    expect([...game.nades.keys()]).toEqual([9]);
    expect([played('smoke_pop').length, played('flashbang').length]).toEqual([1, 1]);
  });

  it('wait at the end of the fuse while the server is late, but not for ever', () => {
    play({});
    emit(nade(11, 1, 1, game.serverTick, flight().o, { x: 0, y: 40, z: 0 }, 'flash'));
    pass(NADES.flash.fuse + 0.1);
    const { y } = game.nades.get(11)!;
    pass(0.2);
    expect(game.nades.get(11)!.y).toBe(y);
    pass(3);
    expect(game.nades.size).toBe(0);
  });

  it('clear with the round', () => {
    play({});
    toss(); emit({ k: 'roundStart', round: 2, swapped: false });
    expect(game.nades.size).toBe(0);
  });
});

describe('blindness', () => {
  it('holds, fades and ends', () => {
    play({});
    emit({ k: 'flashed', amount: 0.9, seconds: 2 }); frame();
    expect(live.flash).toBeCloseTo(0.9);
    expect(played('flash_ring')).toHaveLength(1);
    pass(0.5); expect(live.flash).toBeCloseTo(0.9);
    pass(0.8); const fading = live.flash;
    expect(fading).toBeGreaterThan(0.05); expect(fading).toBeLessThan(0.8);
    pass(0.3); expect(live.flash).toBeLessThan(fading);
    pass(0.6); expect(live.flash).toBe(0);
  });

  it('is not shortened by a weaker flash, and ends with the next life', () => {
    play({});
    emit({ k: 'flashed', amount: 1, seconds: 3 }); pass(0.2);
    emit({ k: 'flashed', amount: 0.2, seconds: 0.4 }); pass(0.5);
    expect(live.flash).toBe(1);
    alive(340, { spawnId: 2 }); frame();
    expect(live.flash).toBe(0);
  });

  it('fog follows the cloud: it swells, has a soft edge, and ends with it', () => {
    play({});
    const t = Math.round(game.serverTick), cloud = (o: object): GameEvent => world({ clouds: [{ id: 1, kind: 'smoke', x: spawn.x, y: spawn.y, z: spawn.z, r: 4.2, from: t, until: t + 60 * 15, ...o }] });
    emit(cloud({})); frame();
    expect(live.fogged).toBeLessThan(0.2);
    pass(SMOKE.grow);
    expect(live.fogged).toBe(1);
    // Standing on the rim.
    emit(cloud({ x: spawn.x + 3.4, from: 0 })); frame();
    expect(live.fogged).toBeGreaterThan(0.1); expect(live.fogged).toBeLessThan(0.9);
    emit(cloud({ x: spawn.x + 9, from: 0 })); frame();
    expect(live.fogged).toBe(0);
    emit(cloud({ kind: 'fire', from: 0 })); frame();
    expect(live.fogged).toBe(0);
    const smoke = live.fogColor;
    emit(cloud({ kind: 'eclipse', from: 0, until: t + 60 * 3 })); frame();
    expect(live.fogged).toBe(1); expect(live.fogColor).not.toBe(smoke);
    pass(3);
    expect(live.fogged).toBe(0);
  });
});

describe('smoke in a building', () => {
  const slab = (y0: number, y1: number) => ({ x0: -20, y0, z0: -20, x1: 20, y1, z1: 20 });
  const rays = new CollisionWorld([slab(-1, 0), slab(3, 3.2)]);
  const cloud: CloudItem = { id: 1, kind: 'smoke', x: 0, y: 0, z: 0, r: 4.2, from: 0, until: 9000 };
  const p = (x: number, y: number): Vec3 => ({ x, y, z: 0.1 });

  it('stays in its storey', () => {
    expect(fogAt([cloud], p(1, 1.64), 500, rays).amount).toBe(1);
    expect(fogAt([cloud], p(0, 3.6), 500, rays).amount).toBe(0);
    expect(clouded([cloud], p(-9, 1.6), p(9, 1.2), 500, rays)).toBe(true);
    // Upstairs, level or looking down onto the floor that covers it.
    expect(clouded([cloud], p(-9, 3.8), p(9, 3.8), 500, rays)).toBe(false);
    expect(clouded([cloud], p(-9, 5), p(4, 3.3), 500, rays)).toBe(false);
  });

  it('hides what is behind it or deep inside, not what is in front of it', () => {
    expect(clouded([cloud], p(-9, 1.6), p(-5, 1.6), 500, rays)).toBe(false);
    expect(clouded([cloud], p(-9, 1.6), p(0, 1.6), 500, rays)).toBe(true);
    expect(clouded([cloud], p(0, 1.6), p(0.6, 1.6), 500, rays)).toBe(false);
    expect(clouded([{ ...cloud, kind: 'fire' }], p(-9, 1.6), p(9, 1.6), 500, rays)).toBe(false);
    // Not yet there, and as good as gone.
    expect(clouded([cloud], p(-9, 1.6), p(9, 1.6), 1, rays)).toBe(false);
    expect(clouded([cloud], p(-9, 1.6), p(9, 1.6), 8990, rays)).toBe(false);
  });
});

describe('abilities and powers', () => {
  const charged = (a: PlayerSim['ability']): Partial<PlayerSim> => ({ ability: a, boost: STREAK_KILLS });
  const bursts = () => game.fx.filter((f) => f.t === 'burst').length;

  it('are heard and seen at once, and only once', () => {
    play({}, { sim: charged('overdrive') });
    expect(hud()).toMatchObject({ ability: 'overdrive', boost: STREAK_KILLS, abilityLeft: 0 });
    press({ tap: Btn.Ability }); pass(0.05);
    expect([played('ability_overdrive').length, bursts()]).toEqual([1, 1]);
    emit({ k: 'ability', p: 0, a: 'overdrive' });
    expect([played('ability_overdrive').length, bursts()]).toEqual([1, 1]);
    expect(hud().boost).toBe(0);
    expect(hud().abilityLeft).toBeGreaterThan(8.5); expect(hud().abilityLeft).toBeLessThanOrEqual(9);
    // One we did not see coming is played when it is announced.
    emit({ k: 'ability', p: 0, a: 'overdrive' });
    expect(played('ability_overdrive')).toHaveLength(2);
  });

  it('three blinks in a row match three announcements', () => {
    play({}, { sim: charged('blink') });
    for (let i = 0; i < 3; i++) { press({ tap: Btn.Ability }); pass(0.05); }
    expect(hud()).toMatchObject({ boost: 0, charges: 0 });
    for (let i = 0; i < 3; i++) emit({ k: 'ability', p: 0, a: 'blink' });
    expect(played('ability_blink')).toHaveLength(3);
  });

  it('fill the boost with a sound and say which key to press', () => {
    play({}, { sim: { ability: 'recon', boost: 2 } });
    alive(303, { sim: { ability: 'recon', boost: 3 } });
    expect(played('boost_ready')).toHaveLength(1);
    expect(hud().notice).toBe(`${ABILITIES.recon.name} is ready. Press X`);
    const { binds } = useSettings.getState();
    useSettings.setState({ binds: { ...binds, ability: ['KeyL', ''] } });
    alive(306, { sim: { ability: 'recon', boost: 2 } }); alive(309, { sim: { ability: 'recon', boost: 3 } });
    expect(hud().notice).toContain('Press L');
    useSettings.setState({ binds });
  });

  it('time left: Aegis lasts while the shield holds, Phantom comes from the server', () => {
    play({}, { sim: { ability: 'aegis' } });
    emit({ k: 'ability', p: 0, a: 'aegis' });
    alive(303, { self: { overshield: 80 }, sim: { ability: 'aegis' } }); pass(1);
    expect(hud().overshield).toBe(80);
    expect(hud().abilityLeft).toBeCloseTo(ABILITIES.aegis.seconds - 1, 0);
    alive(363, { self: { overshield: 0 } }); frame();
    expect(hud()).toMatchObject({ overshield: 0, abilityLeft: 0 });
    expect(played('shield_break')).toHaveLength(1);
    alive(366, { self: { cloak: 240 } }); frame();
    expect(hud().abilityLeft).toBe(4);
  });

  it('a shield that simply runs out does not break', () => {
    play({}); emit({ k: 'ability', p: 0, a: 'aegis' });
    alive(303, { self: { overshield: 80 } }); pass(ABILITIES.aegis.seconds);
    alive(1150, { self: { overshield: 0 } }); frame();
    expect(played('shield_break')).toHaveLength(0);
  });

  it('Mend is not played when there is nothing to mend', () => {
    play({}, { sim: { power: 'mend', powerN: 1 } });
    press({ tap: Btn.Power }); pass(0.05);
    expect(played('power_mend')).toHaveLength(0);
    alive(303, { self: { hp: 40 }, sim: { power: 'mend', powerN: 1 } }); pass(0.05);
    press({ tap: Btn.Power }); pass(0.05);
    expect(played('power_mend')).toHaveLength(1);
    expect(hud()).toMatchObject({ power: null, powerN: 0 });
  });

  it('of others are heard where they are, and an airstrike marks the ground', () => {
    play({}, { others: [other(1, { x: 20, z: 5 })] });
    emit({ k: 'power', p: 1, w: 'ember', at: [12, 0, 3] }, { k: 'ability', p: 1, a: 'airstrike', at: [4, 0, 9] });
    expect(played('power_ember')[0]!.at).toMatchObject({ x: 12, z: 3 });
    expect(played('ability_airstrike')[0]!.at).toMatchObject({ x: 20, z: 5 });
    expect(played('jet')).toHaveLength(1);
    expect(game.strikes).toHaveLength(1);
    expect(game.strikes[0]!.at - game.time).toBeCloseTo(1.8);
    emit({ k: 'blast', at: [4, 0, 9] });
    expect(game.fx.some((f) => f.t === 'blast' && f.size > 1)).toBe(true);
    pass(3.5);
    expect(game.strikes).toHaveLength(0);
  });

  it('revealed players show through walls until the given tick, also if they only come into view later', () => {
    play({});
    emit({ k: 'reveal', who: [1], until: Math.round(game.serverTick) + 120 });
    alive(303, { others: [other(1, { x: 20 })] }); pass(0.1);
    expect(game.remotes.get(1)!.revealedUntil - game.time).toBeCloseTo(1.9, 1);
    // Whoever comes back to life is hidden again.
    emit({ k: 'kill', killer: 0, victim: 1, assist: 255, w: 'fire', head: false, dx: 0, dz: 0 });
    alive(330, { others: [other(1, { x: 5 })] }); pass(0.1);
    expect(game.remotes.get(1)!.revealedUntil).toBeLessThan(game.time);
  });

  it('every sound asked for by a name put together on the spot exists', () => {
    const asked = [...ABILITY_ORDER.map((a) => `ability_${a}`), ...POWER_ORDER.map((p) => `power_${p}`), 'role_innocent', 'role_impostor', 'role_detective'];
    expect(asked.filter((n) => !(n in SOUNDS))).toEqual([]);
  });
});

describe('on the ground', () => {
  it('the prompt puts crates before bodies before guns, and planting before all of them', () => {
    const { A } = map.def.sites, at = { x: (A.x0 + A.x1) / 2, y: 0, z: (A.z0 + A.z1) / 2 };
    play({}, { sim: at }); pass(0.1);
    const gun = { id: 1, w: 'sniper' as const, ...at, yaw: 0 }, body = { id: 2, victim: 1, ...at, yaw: 0, found: false }, crate = { id: 3, ...at, land: Math.round(game.serverTick) + 60 };
    emit(world({ guns: [gun] })); frame();
    expect(hud().interact).toEqual({ kind: 'gun', label: 'swap for the Harrier LR' });
    emit(world({ guns: [gun], bodies: [body] })); frame();
    expect(hud().interact).toEqual({ kind: 'body', label: 'identify the body' });
    emit(world({ guns: [gun], bodies: [body], crates: [crate] })); frame();
    expect(hud().interact?.kind).toBe('body');
    pass(1.1);
    expect(hud().interact).toEqual({ kind: 'crate', label: 'open the supply crate' });
    expect(played('crate_land')).toHaveLength(1);
    alive(380, { sim: at, bomb: { state: BombState.Carried, carrier: 0 } }); pass(0.05);
    expect(hud()).toMatchObject({ action: 'plant', interact: null });
    emit({ k: 'kill', killer: 1, victim: 0, assist: 255, w: 'frag', head: false, dx: 0, dz: 0 }); frame();
    expect(hud().interact).toBeNull();
  });

  it('an empty slot takes a gun instead of swapping it, and a gun that arrives is drawn aloud', () => {
    play({}, { sim: { primary: null, slot: 1, mag: [0, 13], reserve: [0, 52] } });
    emit(world({ guns: [{ id: 1, w: 'sniper', x: spawn.x, y: spawn.y, z: spawn.z, yaw: 0 }] })); frame();
    expect(hud()).toMatchObject({ primary: null, secondary: 'pistol', slot: 1, mag: 13, interact: { kind: 'gun', label: 'take the Harrier LR' } });
    alive(303, { sim: { primary: 'sniper', slot: 0, mag: [2, 13], reserve: [9, 52], draw: 1 } });
    emit({ k: 'gunTaken', p: 0, w: 'sniper' }); pass(0.05);
    expect([played('draw').length, played('pickup').length]).toEqual([1, 1]);
    expect(hud()).toMatchObject({ primary: 'sniper', mag: 2, reserve: 9 });
    expect(game.view.draw).toBeGreaterThan(0.8);
  });

  it('bare hands neither crash nor reload', () => {
    play({}, { sim: { primary: null, secondary: null, slot: 2, mag: [0, 0], reserve: [0, 0] } });
    press({ tap: Btn.Reload | Btn.Slot1 }); pass(0.3);
    expect(hud()).toMatchObject({ slot: 2, mag: -1, reserve: -1, reload: 0, primary: null, secondary: null });
  });

  it('says nothing about what was there before we came, but makes itself heard afterwards', () => {
    play({});
    const gun = (id: number) => ({ id, w: 'smg' as const, x: 5, y: 0, z: 5, yaw: 0 }), fire = { id: 9, kind: 'fire' as const, x: 5, y: 0, z: 5, r: 3, from: 300, until: 9000 };
    emit(world({ guns: [gun(1)], crates: [{ id: 4, x: 1, y: 0, z: 1, land: 10 }] })); pass(0.1);
    expect([played('drop_gun').length, played('crate_land').length]).toEqual([0, 0]);
    emit(world({ guns: [gun(1), gun(2)], clouds: [fire] })); pass(2);
    expect([played('drop_gun').length, played('fire_ignite').length]).toEqual([1, 1]);
    expect(played('fire_burn').length).toBeGreaterThan(1);
    emit({ k: 'crateDrop', at: [5, 0, 5] }, { k: 'crateOpened', p: 0, power: 'sonar' });
    expect([played('crate_incoming').length, played('crate_open').length]).toEqual([1, 1]);
    expect(hud().notice).toMatch(/^Sonar: .* Press Z$/);
  });
});

describe('movement', () => {
  it('sprint is shown, widens the view and tires', () => {
    play({});
    const { fov } = game.cam;
    press({ held: Btn.Forward | Btn.Sprint }); pass(0.6);
    expect(hud().sprinting).toBe(true);
    expect(hud().stamina).toBeLessThan(1);
    expect(game.view.sprint).toBe(1);
    expect(game.cam.fov).toBeGreaterThan(fov + 1);
    alive(340, { sim: { stamina: 0.002 } }); press({ held: Btn.Forward | Btn.Sprint }); pass(0.1);
    expect(hud().winded).toBe(true);
    expect(played('sprint_breath')).toHaveLength(1);
  });

  it('the view bobs only if the player wants it to', () => {
    const swing = (viewBob: boolean): number => {
      useSettings.setState({ viewBob }); play({}); press({ held: Btn.Forward | Btn.Sprint }); pass(0.5);
      const y: number[] = [];
      for (let i = 0; i < 20; i++) { pass(1 / 60); y.push(game.cam.y - game.sim.y, game.cam.roll * 10); }
      return Math.max(...y.map((v, i) => Math.abs(v - y[i % 2]!)));
    };
    expect(swing(true)).toBeGreaterThan(0.015);
    expect(swing(false)).toBeLessThan(0.002);
    useSettings.setState({ viewBob: true });
  });

  it('nobody hears a cloaked player walk', () => {
    const walk = (cloaked: boolean): number => {
      play({});
      for (let i = 0; i < 30; i++) { alive(303 + i * 3, { others: [other(1, { ...ahead(3 + i * 0.3), cloaked, sprinting: true })] }); pass(0.05); }
      return sounds.filter((s) => s.name.startsWith('step_') && s.at).length;
    };
    expect(walk(false)).toBeGreaterThan(1);
    expect(walk(true)).toBe(0);
  });

  it('the throwing motion runs from 0 to 1', () => {
    play({});
    expect(game.view.throwing).toBe(-1);
    press({ tap: Btn.NadeNext }); pass(0.05); press({ tap: Btn.Nade }); pass(0.1);
    expect(game.view).toMatchObject({ nade: 'flash' });
    expect(game.view.throwing).toBeGreaterThan(0.05); expect(game.view.throwing).toBeLessThan(0.4);
    pass(0.4); expect(game.view.throwing).toBeGreaterThan(0.6);
    pass(0.2); expect(game.view.throwing).toBe(-1);
    expect(hud()).toMatchObject({ nades: '1,0,1', nade: NADE_ORDER.indexOf('smoke') });
  });
});

describe('suppressed weapons', () => {
  const shoot = (w: 'rifle' | 'carbine'): GameEvent => ({ k: 'shot', p: 1, w, h: false, o: [spawn.x, 1.6, spawn.z], y: open, x: 0, s: 5, sp: 0.01 });

  it('animate the shooter without giving them away to the radar or the eye', () => {
    play({}, { others: [other(1, { ...ahead(6), weapon: weaponIndex('carbine') })] });
    const r = game.remotes.get(1)!;
    emit(shoot('carbine'));
    expect(r.firedAt).toBe(game.time);
    expect(r.heardAt).toBeLessThan(0);
    expect(game.fx.some((f) => f.t === 'flash')).toBe(false);
    expect(played('fire_carbine')).toHaveLength(1);
    emit(shoot('rifle'));
    expect(r.heardAt).toBe(game.time);
    expect(game.fx.some((f) => f.t === 'flash')).toBe(true);
  });

  it('have no flash in our own hands either', () => {
    play({}, { primary: 'carbine' });
    press({ held: Btn.Fire }); pass(0.1);
    expect(game.fx.some((f) => f.t === 'tracer')).toBe(true);
    expect(game.fx.some((f) => f.t === 'flash')).toBe(false);
  });
});

describe('under the crosshair', () => {
  const aim = (players: RosterEntry[], mode: RoomState['mode'], o: Partial<RemoteSnap> = {}, role?: Role): void => {
    play({ mode, players }, { others: [other(1, { ...ahead(8), ...o })] });
    if (role) emit({ k: 'role', role, mates: role === 'impostor' ? [1] : [] });
    pass(0.1);
  };

  it('teammates have a name in team modes, enemies do not', () => {
    aim([player(0, 'attackers', 0), player(1, 'attackers', 0)], 'hotspot', { hp: 64 });
    expect(hud().target).toMatchObject({ name: 'P1', tag: '64 health' });
    aim([player(0, 'attackers', 0), player(1, 'defenders', 0)], 'hotspot');
    expect(hud().target).toBeNull();
    aim([player(0, 'none', 0), player(1, 'none', 0)], 'deathmatch');
    expect(hud().target).toBeNull();
  });

  it('everybody has a name and a colour in Impostor mode, and a role only if it is known', () => {
    const two = [player(0, 'none', 0), player(1, 'none', 0)];
    aim(two, 'impostor');
    expect(hud().target).toEqual({ name: 'P1', color: PLAYER_COLORS[1]!.hex, tag: PLAYER_COLORS[1]!.name });
    aim(two, 'impostor', {}, 'impostor');
    expect(hud().target?.tag).toBe('Impostor');
    aim([two[0]!, player(1, 'none', 0, { role: 'detective' })], 'impostor');
    expect(hud().target?.tag).toBe('Detective');
  });

  it('not through smoke, walls or a Phantom cloak', () => {
    const two = [player(0, 'none', 0), player(1, 'none', 0)];
    aim(two, 'impostor', { cloaked: true });
    expect(hud().target).toBeNull();
    aim(two, 'impostor');
    emit(world({ clouds: [{ id: 1, kind: 'smoke', ...ahead(4), r: 2.4, from: 0, until: 9000 }] })); frame();
    expect(hud().target).toBeNull();
    emit(world({})); frame();
    expect(hud().target?.name).toBe('P1');
    // Behind the nearest wall.
    const eye = { x: spawn.x, y: spawn.y + 1.64, z: spawn.z };
    const wall = Array.from({ length: 64 }, (_, i) => (i / 64) * Math.PI * 2).find((yaw) => (map.rays.raycast(eye, { x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) }, 20)?.t ?? 99) < 15)!;
    alive(306, { others: [other(1, { x: spawn.x - Math.sin(wall) * 25, z: spawn.z - Math.cos(wall) * 25 })] }); input.yaw = wall; pass(0.2);
    expect(hud().target).toBeNull();
  });
});

describe('hotspot', () => {
  const zone = (o: Partial<ZoneSnap> = {}): ZoneSnap => ({ index: 1, holder: 'none', moves: 90, ...o });
  const inside = (): Partial<PlayerSim> => { const z = map.def.hotspots[1]!; return { x: (z.x0 + z.x1) / 2, y: 0, z: (z.z0 + z.z1) / 2 }; };

  it('fills the HUD from the snapshot', () => {
    play({ mode: 'hotspot' }, { zone: zone({ holder: 'contested' }), sim: inside() });
    expect(hud()).toMatchObject({ zoneName: map.def.hotspots[1]!.name, zoneHolder: 'contested', zoneMoves: 2, inZone: true });
    alive(303, { zone: zone() }); frame();
    expect(hud().inZone).toBe(false);
    alive(306); frame();
    expect(hud()).toMatchObject({ zoneName: '', zoneHolder: 'none', zoneMoves: 0 });
    emit({ k: 'matchStart' });
    expect(hud().banner?.sub).toContain(map.def.hotspots[0]!.name);
  });

  it('ticks while our team scores and announces the next zone', () => {
    play({ mode: 'hotspot' }, { zone: zone({ holder: 'defenders' }) }); pass(2);
    expect(played('zone_tick')).toHaveLength(0);
    alive(420, { zone: zone({ holder: 'attackers' }) }); pass(3);
    expect(played('zone_tick')).toHaveLength(3);
    emit({ k: 'zone', i: 2 });
    expect(hud().banner?.title).toBe(map.def.hotspots[2]!.name);
    expect(played('zone_move')).toHaveLength(1);
  });
});

describe('impostor', () => {
  const four = (o: Partial<RosterEntry>[] = []): RosterEntry[] => [0, 1, 2, 3].map((i) => player(i, 'none', 0, { alive: true, ...o[i] }));
  const start = (a: Parameters<typeof alive>[1] = {}): void => play({ mode: 'impostor', players: four() }, a);
  const secret: GameEvent = { k: 'kill', killer: 255, victim: 2, assist: 255, w: 'unknown', head: false, dx: 1, dz: 0, secret: true };
  const body = { id: 40, victim: 2, ...ahead(3), yaw: 0.4, found: false };

  it('reveals the role with its own sound and keeps it on the HUD', () => {
    start();
    expect(hud().role).toBeNull();
    emit({ k: 'roundLive' }, { k: 'role', role: 'impostor', mates: [1, 3] }); frame();
    expect(hud()).toMatchObject({ role: 'impostor', mates: 'P1, P3', banner: { title: 'You are an impostor', tone: 'bad' } });
    expect(hud().banner!.sub).toContain('P1 and P3');
    expect([played('role_impostor').length, played('round_live').length]).toEqual([1, 0]);
    pass(6);
    expect(hud()).toMatchObject({ role: 'impostor', banner: null });
    // The next round begins without one.
    emit({ k: 'roundStart', round: 2, swapped: false });
    alive(660, { phase: Phase.Freeze }); frame();
    expect(hud()).toMatchObject({ role: null, mates: '', banner: { title: 'Round 2' } });
    alive(663); emit({ k: 'role', role: 'innocent', mates: [] }); frame();
    expect(hud()).toMatchObject({ role: 'innocent', mates: '', banner: { tone: 'good' } });
  });

  it('gives the role back after a reconnect, from the roster', () => {
    start(); emit({ k: 'role', role: 'impostor', mates: [3] });
    setApp({ room: room({ mode: 'impostor', phase: Phase.Live, players: four([{ role: 'impostor' }, { role: 'detective' }, {}, { role: 'impostor' }]) }) });
    game.enterRoom('industrial', 0, true); game.begin();
    expect(hud().role).toBeNull();
    alive(400); frame();
    expect(hud()).toMatchObject({ role: 'impostor', mates: 'P3' });
  });

  it('a secret kill leaves a body but no line in the feed', () => {
    start({ others: [other(2, ahead(3))] });
    emit(secret);
    expect(hud().feed).toEqual([]);
    expect(game.remotes.has(2)).toBe(false);
    expect(game.corpses).toHaveLength(1);
    expect(game.corpses[0]).toMatchObject({ owner: 2, keep: true, found: false, dx: 1 });
    // The list of bodies of the same tick is about this one, whichever of the two comes first.
    emit(world({ bodies: [body] }));
    expect(game.corpses).toHaveLength(1);
    start({ others: [other(2, ahead(3))] });
    emit(world({ bodies: [body] }), secret);
    expect(game.corpses).toHaveLength(1);
    expect(game.corpses[0]).toMatchObject({ owner: 2, keep: true, dx: 1 });
    // Our own kills we do get to see.
    emit({ k: 'kill', killer: 0, victim: 3, assist: 255, w: 'knife', head: false, dx: 0, dz: 0 });
    expect(hud().feed).toMatchObject([{ killer: 'P0', victim: 'P3', mine: true }]);
  });

  it('bodies are there again for someone who reconnects, and lie still', () => {
    start();
    game.enterRoom('industrial', 0, true); game.begin(); alive(400);
    emit(world({ bodies: [body, { ...body, id: 41, victim: 3, found: true }] })); frame();
    expect(game.corpses.map((c) => [c.owner, c.keep, c.found])).toEqual([[2, true, false], [3, true, true]]);
    expect(game.time - game.corpses[0]!.at).toBeGreaterThan(10);
    emit(world({ bodies: [{ ...body, found: true }] }));
    expect(game.corpses.map((c) => [c.owner, c.found])).toEqual([[2, true]]);
    emit({ k: 'roundStart', round: 3, swapped: false }, world({}));
    expect(game.corpses).toEqual([]);
  });

  it('a found body is announced to all, with the clue for whoever got one', () => {
    start({ others: [other(2, ahead(1))] });
    emit(secret, world({ bodies: [{ ...body, ...ahead(1) }] }), { k: 'role', role: 'detective', mates: [] }); frame();
    expect(hud().interact).toEqual({ kind: 'body', label: 'inspect the body' });
    const clue = 'Killed 23 s ago with the Kestrel SD, from 31 m away';
    emit({ k: 'bodyFound', by: 0, victim: 2, role: 'innocent', clue });
    expect(hud()).toMatchObject({ banner: { title: 'You found P2', sub: 'P2 was innocent' }, notice: clue });
    // Known to be dead now, but not who did it.
    expect(hud().feed).toMatchObject([{ killer: '', victim: 'P2', weapon: 'unknown' }]);
    expect(game.corpses[0]!.found).toBe(true);
    expect(played('body_found')).toHaveLength(1);
    pass(7); expect(hud().notice).toBe(clue);
    pass(1.5); expect(hud().notice).toBe('');
    emit({ k: 'bodyFound', by: 1, victim: 3, role: 'impostor', clue: '' });
    expect(hud()).toMatchObject({ banner: { title: 'P1 found P3', sub: 'P3 was an impostor' }, notice: '' });
  });

  it('the end of a round names the impostors and tells winners from losers', () => {
    start(); emit({ k: 'role', role: 'innocent', mates: [] });
    setApp({ room: room({ mode: 'impostor', phase: Phase.RoundEnd, players: four([{ role: 'innocent' }, { role: 'impostor' }, { role: 'innocent' }, { role: 'innocent' }]) }) });
    emit({ k: 'roundEnd', winner: 'innocents', reason: 'time' });
    expect(hud().banner).toMatchObject({ title: 'Innocents win the round', sub: 'Time ran out. P1 was the impostor', tone: 'good' });
    expect(played('round_win')).toHaveLength(1);
    emit({ k: 'roundEnd', winner: 'impostors', reason: 'elimination' });
    expect(hud().banner).toMatchObject({ title: 'Impostors win the round', tone: 'bad' });
    expect(played('round_lose')).toHaveLength(1);
  });

  it('before the round everyone can move but not shoot', () => {
    start({ phase: Phase.Freeze });
    press({ held: Btn.Forward | Btn.Fire }); pass(0.5);
    expect(Math.hypot(game.sim.vx, game.sim.vz)).toBeGreaterThan(3);
    expect(game.sim.mag[0]).toBe(30);
  });
});

describe('results for someone who comes in while they are up', () => {
  it.each<[RoomState['mode'], Partial<RoomState>, object]>([
    ['hotspot', { scoreAttackers: 150, scoreDefenders: 90 }, { winner: 'attackers', winnerIdx: 255 }],
    ['hotspot', { scoreAttackers: 80, scoreDefenders: 80 }, { winner: 'none', winnerIdx: 255 }],
    ['bomb', { scoreAttackers: 3, scoreDefenders: 1 }, { winner: 'attackers', winnerIdx: 255 }],
    ['impostor', { players: [player(0, 'none', 9, { score: 4 }), player(1, 'none', 1, { score: 11 }), player(2, 'none', 0, { score: 30, deployed: false })] }, { winner: 'none', winnerIdx: 1 }],
    ['deathmatch', { players: [player(0, 'none', 9), player(1, 'none', 3, { score: 11 })] }, { winner: 'none', winnerIdx: 0 }],
  ])('%s', (mode, o, want) => {
    enter({ mode, ...o }); snapshot(303, Phase.MatchEnd); frame();
    expect(hud().result).toEqual(want);
  });
});

describe('texts', () => {
  it('bomb and deathmatch say what they always said', () => {
    play({});
    emit({ k: 'matchStart' }); expect(hud().banner).toMatchObject({ title: 'Match start', sub: 'Good luck', tone: 'neutral' });
    emit({ k: 'roundStart', round: 2, swapped: false }); expect(hud().banner).toMatchObject({ title: 'Round 2', sub: 'Plant the charge at A or B', tone: 'attackers' });
    emit({ k: 'roundEnd', winner: 'defenders', reason: 'defused' }); expect(hud().banner).toMatchObject({ title: 'Defenders win the round', sub: 'Charge defused', tone: 'defenders' });
    emit({ k: 'bombPicked', p: 0 }); expect(hud().banner).toMatchObject({ title: 'You have the charge', sub: 'Hold E inside a bombsite' });
    play({ mode: 'deathmatch' }); emit({ k: 'matchStart' }); expect(hud().banner?.sub).toBe('Free-for-all');
  });

  it('warm-up shows hints with the keys of this player, one after another', () => {
    play({ phase: Phase.Warmup }, { phase: Phase.Warmup });
    const seen = new Set<string>();
    for (let i = 1; i < 80; i++) { alive(300 + i * 60, { phase: Phase.Warmup }); pass(1); if (hud().notice) seen.add(hud().notice); }
    expect(seen.size).toBe(6);
    expect([...seen].some((h) => h.startsWith('Hold Shift'))).toBe(true);
    expect([...seen].join()).not.toMatch(/undefined|–/);
  });
});

describe('events about players nobody knows', () => {
  it.each(['bomb', 'hotspot', 'impostor', 'deathmatch'] as const)('do no harm in %s', (mode) => {
    play({ mode });
    emit(
      { k: 'shot', p: 88, w: 'lmg', h: false, o: [0, 1, 0], y: 0, x: 0, s: 1, sp: 0.1 }, { k: 'reload', p: 88 }, { k: 'spawn', p: 88 },
      { k: 'kill', killer: 87, victim: 88, assist: 86, w: 'airstrike', head: false, dx: 0, dz: 0 }, { k: 'kill', killer: 255, victim: 88, assist: 255, w: 'unknown', head: false, dx: 0, dz: 0, secret: true },
      ...ABILITY_ORDER.map((a): GameEvent => ({ k: 'ability', p: 88, a })), ...POWER_ORDER.map((w): GameEvent => ({ k: 'power', p: 88, w })),
      { k: 'reveal', who: [88, 200], until: 9999 }, { k: 'reveal', who: [], until: 0 }, { k: 'crateOpened', p: 88, power: 'dash' }, { k: 'gunTaken', p: 88, w: 'smg' },
      { k: 'role', role: 'impostor', mates: [88] }, { k: 'bodyFound', by: 88, victim: 89, role: 'detective', clue: '' }, { k: 'zone', i: 99 },
      world({ bodies: [{ id: 1, victim: 88, x: 0, y: 0, z: 0, yaw: 0, found: false }] }),
    );
    alive(320, { others: [other(88, ahead(4))] }); pass(0.4);
    expect(game.remotes.has(88)).toBe(true);
    emit({ k: 'roundEnd', winner: 'impostors', reason: 'forfeit' }, { k: 'matchEnd', winner: 'none', winnerIdx: 88 }); pass(0.1);
    expect(hud().result).toEqual({ winner: 'none', winnerIdx: 88 });
  });
});
