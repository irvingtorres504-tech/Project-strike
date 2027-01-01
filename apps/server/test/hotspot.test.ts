import { describe, expect, it } from 'vitest';
import { eyeOf, HOTSPOT, inZone, Phase, TICK_RATE, type RoomOptions } from '@strike/shared';
import { Room, type MatchResult } from '../src/game/room.ts';
import type { Rules } from '../src/game/rules.ts';
import { base, Bot, calm, party, quick, run, until } from './bot.ts';

const hot = (n: number, rules: Partial<Rules> = {}, opts: Partial<RoomOptions> = {}) => party(n, { mode: 'hotspot', ...opts }, rules);
/** Somewhere inside the first zone of the industrial map. */
const spot = (b: Bot, i = 0): void => b.put(-4 + i, -2);

describe('hotspot', () => {
  it('warms up until both sides are in, counts down, and goes straight to live play', () => {
    const room = new Room('H', { ...base, mode: 'hotspot' }, quick), a = new Bot(room, 'A').join('attackers');
    run(room, 1, [a]);
    expect(room.phase).toBe(Phase.Warmup);
    expect(a.p.alive).toBe(true);
    expect(a.snap!.zone).toMatchObject({ index: 0, holder: 'none' });
    const b = new Bot(room, 'B').join(), seen = new Set<number>();
    expect(b.p.team).toBe('defenders');
    until(room, [a, b], () => { seen.add(room.phase); return room.phase === Phase.Live; }, 3);
    expect(seen.has(Phase.Freeze)).toBe(false);
    expect(room.round).toBe(0);
    expect(a.got('matchStart')).toHaveLength(1);
    expect(a.states.at(-1)).toMatchObject({ mode: 'hotspot', goal: 150, round: 0 });
    // Each side begins at home.
    expect(a.p.sim.z).toBeGreaterThan(20); expect(b.p.sim.z).toBeLessThan(-20);
    room.leave(b.p); run(room, 0.1, [a]);
    expect(room.phase).toBe(Phase.Warmup);
    expect(a.got('notice')).toHaveLength(1);
  });

  it('gives a point a second to the only side in the zone, however many they are', () => {
    const t = hot(4), [a, d, a2] = t.bots as [Bot, Bot, Bot];
    t.wait(3);
    expect([t.room.scoreA, t.room.scoreD]).toEqual([0, 0]);
    spot(a); spot(a2, 2); t.wait(5);
    expect([t.room.scoreA, t.room.scoreD]).toEqual([5, 0]);
    expect(d.snap!.zone).toMatchObject({ index: 0, holder: 'attackers' });
    expect(d.sees(a)).toMatchObject({ score: 5 }); expect(d.sees(a2)).toMatchObject({ score: 5 }); expect(d.sees(d)).toMatchObject({ score: 0 });
    expect(d.states.at(-1)).toMatchObject({ scoreAttackers: 5, scoreDefenders: 0 });
    // Contested: nobody scores.
    spot(d, 4); t.wait(4);
    expect([t.room.scoreA, t.room.scoreD]).toEqual([5, 0]);
    expect(a.snap!.zone!.holder).toBe('contested');
    // The dead hold nothing.
    t.slay(a, d); t.slay(a2, d); t.wait(3);
    expect([t.room.scoreA, t.room.scoreD]).toEqual([5, 3]);
    expect(d.sees(d)).toMatchObject({ score: 3, kills: 2 });
    // On the roof above it is outside.
    d.put(-4, -2, 7.3); t.wait(2);
    expect(t.room.scoreD).toBe(3);
    expect(a.snap!.zone!.holder).toBe('none');
  });

  it('moves the zone in order and back to the first', () => {
    const t = hot(2, { zoneSeconds: 3 }), [a] = t.bots as [Bot, Bot], n = t.room.map.def.hotspots.length;
    expect(n).toBeGreaterThan(1);
    const { x0, x1, z1 } = t.room.map.def.hotspots[1]!;
    t.until(() => a.got('zone').length === 1, 3);
    expect(a.got('zone')[0]!.i).toBe(1);
    t.wait(0.1);
    expect(a.snap!.zone).toMatchObject({ index: 1, holder: 'none' });
    expect(a.snap!.zone!.moves).toBeGreaterThan(2.5 * TICK_RATE); expect(a.snap!.zone!.moves).toBeLessThanOrEqual(3 * TICK_RATE);
    // The old one is worth nothing now.
    spot(a); t.wait(1.2); expect(t.room.scoreA).toBe(0);
    a.put((x0 + x1) / 2, z1 - 1); t.wait(1.1); expect(t.room.scoreA).toBeGreaterThan(0);
    t.wait(3 * n);
    expect(a.got('zone').map((e) => e.i).slice(0, n + 1)).toEqual([...Array.from({ length: n - 1 }, (_, i) => i + 1), 0, 1]);
  });

  it('ends when a side reaches the goal chosen before the match', () => {
    const t = hot(3, {}, { hotspotGoal: 75 }), [a, d, a2] = t.bots as [Bot, Bot, Bot], results: MatchResult[] = [];
    t.room.onMatchEnd = (r) => results.push(r);
    t.room.configure({ ...t.room.options, hotspotGoal: 250 });
    expect(t.room.state(a.p)).toMatchObject({ goal: 75, hotspotGoal: 250 });
    t.slay(d, a);
    t.room.scoreA = 73; spot(a);
    t.wait(1); expect(t.room.phase).toBe(Phase.Live);
    t.until(() => t.room.phase === Phase.MatchEnd, 1.2);
    expect(d.got('matchEnd')).toEqual([{ k: 'matchEnd', winner: 'attackers', winnerIdx: 255 }]);
    expect(results).toHaveLength(1);
    expect(results[0]!.mode).toBe('hotspot');
    expect(results[0]!.players.map((p) => [p.name, p.won, p.kills, p.deaths])).toEqual([['P0', true, 1, 0], ['P1', false, 0, 1], ['P2', true, 0, 0]]);
    t.until(() => t.room.phase === Phase.Live, 5);
    expect([t.room.scoreA, a.p.score, a2.p.score, a.p.kills]).toEqual([0, 0, 0, 0]);
    expect(t.room.state(a.p).goal).toBe(250);
  });

  it('goes to the higher score when time runs out, or to nobody', () => {
    for (const [a, d, winner] of [[10, 12, 'defenders'], [12, 10, 'attackers'], [7, 7, 'none']] as const) {
      const t = hot(2, { hotspotSeconds: 4 }), results: MatchResult[] = [];
      t.room.onMatchEnd = (r) => results.push(r);
      t.room.scoreA = a; t.room.scoreD = d;
      t.until(() => t.room.phase === Phase.MatchEnd, 5);
      expect(t.bots[0]!.got('matchEnd')[0]).toMatchObject({ winner });
      expect(results[0]!.players.map((p) => p.won)).toEqual([winner === 'attackers', winner === 'defenders']);
    }
  });

  it('brings players back after a while, protected, away from enemies and from the zone', () => {
    const t = hot(6), [a, d, a2, d2, a3, d3] = t.bots as [Bot, Bot, Bot, Bot, Bot, Bot];
    // The attackers hold the north-west, the defenders the south.
    let near = 0, total = 0, close = 0, watched = 0;
    for (let i = 0; i < 25; i++) {
      a2.put(-20, -9); a3.put(-14, -20); d.put(0, 26); d2.put(30, 27); d3.put(-20, 27);
      t.slay(a, d); const died = t.room.tick;
      t.until(() => a.p.alive);
      expect(t.room.tick - died).toBe(HOTSPOT.respawnSeconds * TICK_RATE);
      expect(a.p.shieldUntil).toBeGreaterThan(t.room.tick);
      const { x, y, z } = a.p.sim;
      expect(inZone(t.room.map.def.hotspots[0]!, x, y, z)).toBe(false);
      total++;
      if (Math.hypot(x + 17, z + 14) < Math.hypot(x, z - 26)) near++;
      const foes = [d, d2, d3].map((q) => q.p);
      if (foes.some((q) => Math.hypot(q.sim.x - x, q.sim.z - z) < 17.9)) close++;
      if (foes.some((q) => t.room.map.rays.clear(eyeOf(q.sim), { x, y: y + 1.4, z }))) watched++;
    }
    expect(near / total).toBeGreaterThan(0.9);
    expect(close).toBe(0);
    expect(watched).toBe(0);
  });

  it('does not hand out an instant return for changing sides', () => {
    const t = hot(3), c = t.bots[2]!;
    expect(t.room.setTeam(c.p, 'defenders')).toBeNull();
    expect(c.p).toMatchObject({ team: 'defenders', alive: false });
    t.wait(HOTSPOT.respawnSeconds - 0.1); expect(c.p.alive).toBe(false);
    t.wait(0.2); expect(c.p.alive).toBe(true);
    expect(t.room.items.guns).toHaveLength(0);
  });

  it('lets a late player in at once', () => {
    const t = hot(3), late = new Bot(t.room, 'Late').join();
    expect(late.p.alive).toBe(true);
    expect(late.p.team).toBe('defenders');
  });

  it('is played to the end of the clock on every map', () => {
    for (const map of ['industrial', 'desert', 'downtown'] as const) {
      const room = new Room('H', { ...base, mode: 'hotspot', map }, { ...calm, zoneSeconds: 2, hotspotSeconds: 9 });
      const bots = [new Bot(room, 'A').join(), new Bot(room, 'B').join()];
      until(room, bots, () => room.phase === Phase.MatchEnd, 12);
      expect(bots[0]!.got('zone').length, map).toBeGreaterThanOrEqual(3);
    }
  });
});
