import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { GameMode, RoomState, RosterEntry } from '@strike/shared';

vi.hoisted(() => { Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null, setItem: () => {} }, configurable: true }); });
vi.mock('../src/audio/engine.ts', () => ({ audio: {}, uiSound: { hover: () => {}, click: () => {} } }));

const { project } = await import('../src/ui/project.ts');
const { outcome, ranked } = await import('../src/ui/standings.ts');

describe('marks over the world', () => {
  const W = 1280, H = 720, EYE = { x: 4, y: 1.64, z: -9, yaw: 0, pitch: 0, roll: 0, fov: 58.7 };

  it('fall exactly where the 3D camera draws the same point', () => {
    const cam = new PerspectiveCamera(EYE.fov, W / H, 0.05, 260);
    for (const [yaw, pitch, roll] of [[0, 0, 0], [0.7, -0.2, 0], [-2.6, 0.45, 0], [3.1, 0.1, 0.35], [1.4, -0.9, -0.2]] as const) {
      cam.position.set(EYE.x, EYE.y, EYE.z); cam.rotation.set(pitch, yaw, roll, 'YXZ'); cam.updateMatrixWorld();
      for (const [a, b, d] of [[0, 0, 5], [0.3, 0.1, 20], [-0.35, -0.2, 60], [0.1, 0.25, 3]] as const) {
        const p = new Vector3(a * d, b * d, -d).applyMatrix4(cam.matrixWorld), want = p.clone().project(cam);
        const got = project({ ...EYE, yaw, pitch, roll }, W, H, p, 0, 0);
        expect(got.inside).toBe(true);
        expect(got.x).toBeCloseTo((want.x + 1) * (W / 2), 3);
        expect(got.y).toBeCloseTo((1 - want.y) * (H / 2), 3);
        expect(got.dist).toBeCloseTo(p.distanceTo(cam.position), 5);
      }
    }
  });

  it('slide along the edge on the side to turn to when they are out of view', () => {
    const at = (x: number, y: number, z: number) => project(EYE, W, H, { x: EYE.x + x, y: EYE.y + y, z: EYE.z + z }, 90, 178);
    // Looking towards -Z: +X is on the right.
    expect(at(30, 0, -2)).toMatchObject({ inside: false, x: W - 90, y: H / 2 });
    expect(at(-30, 0, 0)).toMatchObject({ inside: false, x: 90, y: H / 2 });
    expect(at(20, 0, 20)).toMatchObject({ inside: false, x: W - 90, y: H / 2 });
    expect(at(0, 40, -5)).toMatchObject({ inside: false, x: W / 2, y: 178 });
    expect(at(0, 0, 25)).toMatchObject({ inside: false, x: W / 2, y: H - 178 });
    for (let i = 0; i < 64; i++) {
      const m = at(Math.sin(i / 5) * 30, Math.cos(i * 1.7) * 9, Math.cos(i / 5) * 30);
      expect(Math.hypot((m.x - W / 2) / (W / 2 - 90), (m.y - H / 2) / (H / 2 - 178))).toBeLessThan(1.0001);
    }
  });
});

const player = (idx: number, o: Partial<RosterEntry> = {}): RosterEntry => ({
  idx, name: `P${idx}`, team: 'none', kills: 0, deaths: 0, assists: 0, damage: 0, headshots: 0, ping: 0, connected: true, deployed: true, alive: true, role: null, score: 0, ...o,
});
const room = (mode: GameMode, players: RosterEntry[], o: Partial<RoomState> = {}): RoomState => ({
  name: 'R', isPrivate: true, map: 'industrial', mode, maxPlayers: 10, roundsToWin: 5, dmMinutes: 5, hotspotGoal: 150, code: 'ABCDE', hostIdx: 0,
  scoreAttackers: 0, scoreDefenders: 0, round: 1, goal: 5, phase: 6, players, ...o,
});

describe('standings', () => {
  const list = [player(0, { kills: 9, deaths: 2, score: 1 }), player(1, { kills: 3, deaths: 1, score: 8 }), player(2, { kills: 9, deaths: 1, score: 1 })];
  const order = (mode: GameMode) => ranked(mode, list).map((p) => p.idx);

  it('follow what decides each mode', () => {
    expect(order('deathmatch')).toEqual([2, 0, 1]);
    expect(order('bomb')).toEqual([2, 0, 1]);
    expect(order('impostor')).toEqual([1, 2, 0]);
    expect(order('hotspot')).toEqual([1, 2, 0]);
  });

  it('results say who won, and by how much, in every mode', () => {
    const teams = [player(0, { team: 'attackers', kills: 4 }), player(1, { team: 'defenders', kills: 1 })];
    const bomb = room('bomb', teams, { scoreAttackers: 5, scoreDefenders: 3 });
    expect(outcome(bomb, { winner: 'attackers', winnerIdx: 255 }, 0)).toEqual({ won: true, title: 'Victory', line: 'Attackers win 5 to 3. Best player: P0, 4 kills.' });
    expect(outcome(bomb, { winner: 'attackers', winnerIdx: 255 }, 1)).toMatchObject({ won: false, title: 'Defeat' });
    const level = room('hotspot', teams, { scoreAttackers: 92, scoreDefenders: 92 });
    expect(outcome(level, { winner: 'none', winnerIdx: 255 }, 0)).toEqual({ won: false, title: 'Draw', line: 'Both teams end level at 92.' });
    expect(outcome(room('impostor', list), { winner: 'none', winnerIdx: 1 }, 1)).toEqual({ won: true, title: 'Victory', line: 'P1 wins the match with 8 points.' });
    expect(outcome(room('impostor', list), { winner: 'none', winnerIdx: 2 }, 1)).toEqual({ won: false, title: 'Defeat', line: 'P2 wins the match with 1 point.' });
    expect(outcome(room('deathmatch', list), { winner: 'none', winnerIdx: 0 }, 1)).toMatchObject({ title: 'Defeat', line: 'P0 wins the match with 9 kills.' });
    expect(outcome(room('deathmatch', list), { winner: 'none', winnerIdx: 255 }, 1)).toMatchObject({ title: 'Draw', line: 'Nobody wins the match.' });
  });
});
