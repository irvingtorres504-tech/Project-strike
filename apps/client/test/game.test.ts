import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BombState, Btn, createSim, decodeCmds, encodeSnapshot, loadMap, Phase, type BombSnap, type PlayerSim, type RemoteSnap, type RoomState } from '@strike/shared';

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
const { useHud } = await import('../src/state/hud.ts');

const player = (idx: number, team: 'attackers' | 'defenders' | 'none', kills: number) => ({
  idx, name: `P${idx}`, team, kills, deaths: 0, assists: 0, damage: 0, headshots: 0, ping: 0, connected: true, deployed: true, alive: false,
});
const room = (o: Partial<RoomState>): RoomState => ({
  name: 'R', isPrivate: true, map: 'industrial', mode: 'bomb', maxPlayers: 4, roundsToWin: 3, dmMinutes: 3,
  code: 'ABCDE', hostIdx: 0, scoreAttackers: 1, scoreDefenders: 3, round: 4, goal: 3, phase: Phase.MatchEnd,
  players: [player(0, 'attackers', 1), player(1, 'defenders', 3)], ...o,
});
const NO_BOMB: BombSnap = { state: BombState.None, carrier: 255, x: 0, y: 0, z: 0, timer: 0, progress: 0, actor: 255 };
const snapshot = (tick: number, phase: Phase): void => game.onSnapshot(encodeSnapshot({ tick, ack: 0, phase, timeLeft: 100, self: null, others: [], bomb: NO_BOMB }));
const frame = (): void => game.update(1 / 60);
const enter = (o: Partial<RoomState>): void => { setApp({ room: room(o), myIdx: 0, screen: 'playing' }); game.enterRoom('industrial', 0); game.begin(); };

const el = {} as HTMLElement;
const seconds = (s: number): void => { for (let i = 0; i < Math.round(s * 60); i++) frame(); };
const press = (o: { held?: number; tap?: number }): void => { Object.assign(input, o); };
/** Our own character alive at the attackers' first spawn. */
function alive(tick: number, o: { sim?: Partial<PlayerSim>; primary?: 'rifle' | 'sniper'; spawnId?: number; bomb?: Partial<BombSnap>; others?: RemoteSnap[] } = {}): void {
  const at = loadMap('industrial').def.spawns.attackers[0]!;
  game.onSnapshot(encodeSnapshot({
    tick, ack: 0, phase: Phase.Live, timeLeft: 100, others: o.others ?? [], bomb: { ...NO_BOMB, ...o.bomb },
    self: { alive: true, shielded: false, spawnId: o.spawnId ?? 1, spawnYaw: 1, hp: 100, armor: 100, respawn: 0, sim: { ...createSim(o.primary), x: at.x, y: at.y, z: at.z, ...o.sim } },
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
    const planter: RemoteSnap = { idx: 1, alive: true, grounded: true, ads: false, reloading: false, using: true, shielded: false, x: 25, y: 0, z: -14, yaw: 0, pitch: 0, crouch: 0, weapon: 0, hp: 255 };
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
