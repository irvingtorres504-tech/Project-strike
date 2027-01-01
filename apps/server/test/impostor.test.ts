import { describe, expect, it } from 'vitest';
import { Btn, IMPOSTOR, Phase, RECONNECT, STREAK_KILLS, type GameEvent, type RosterEntry } from '@strike/shared';
import { Room, type MatchResult } from '../src/game/room.ts';
import type { Rules } from '../src/game/rules.ts';
import { base, Bot, calm, party, quick, run, until, type Party } from './bot.ts';

const { points } = IMPOSTOR;

/** A live round with the roles already dealt. `events` are kept from the moment it went live. */
function round(n: number, rules: Partial<Rules> = {}, rounds = 3) {
  const t = party(n, { mode: 'impostor', roundsToWin: rounds }, rules);
  return { ...t, ...cast(t) };
}
/** Who is what in the current round. */
function cast(t: Pick<Party, 'bots'>) {
  const of = (role: string): Bot[] => t.bots.filter((b) => b.p.role === role);
  return { bad: of('impostor'), good: t.bots.filter((b) => b.p.role && b.p.role !== 'impostor'), plain: of('innocent'), detective: of('detective')[0] };
}

describe('impostor rounds', () => {
  it('waits for enough players, then lets them spread out unharmed before roles are dealt', () => {
    const room = new Room('I', { ...base, mode: 'impostor' }, { ...quick, prepSeconds: 2, firstCrateSeconds: 1e6 });
    const bots = [new Bot(room, 'A').join('attackers'), new Bot(room, 'B').join('defenders')], [a, b] = bots as [Bot, Bot];
    run(room, 1, bots);
    expect(room.phase).toBe(Phase.Warmup);
    expect([a.p.team, b.p.team]).toEqual(['none', 'none']);
    // Free respawns meanwhile.
    room.hurt(b.p, a.p, { raw: 999, health: 999, armor: 0 }, 'body', 'rifle', 0, 0);
    run(room, 3, bots);
    expect(b.p.alive).toBe(true);
    bots.push(new Bot(room, 'C').join());
    until(room, bots, () => room.phase === Phase.Freeze, 2);
    expect(room.round).toBe(1);
    expect(bots.every((q) => q.p.role === null && q.p.alive)).toBe(true);
    for (const q of bots) for (const o of bots) if (q !== o) expect(Math.hypot(q.p.sim.x - o.p.sim.x, q.p.sim.z - o.p.sim.z)).toBeGreaterThan(8);
    b.put(0, 23); a.put(0, 26); a.lookAt(b); a.buttons = Btn.Fire | Btn.Nade | Btn.Forward;
    run(room, 0.5, bots);
    room.hurt(b.p, a.p, { raw: 50, health: 50, armor: 0 }, 'body', 'rifle', 0, 0);
    expect(b.p.hp).toBe(100);
    expect(a.p.sim).toMatchObject({ mag: [30, 13], nades: [1, 1, 1] });
    expect(a.p.sim.z).toBeLessThan(26 - 0.5);
    a.buttons = 0;
    until(room, bots, () => room.phase === Phase.Live, 3);
    expect(bots.map((q) => q.got('role').length)).toEqual([1, 1, 1]);
  });

  it('starts a full room well apart', () => {
    const t = party(10, { mode: 'impostor' }, { prepSeconds: 0.5, endSeconds: 0.1 });
    for (let i = 2; i <= 3; i++) {
      for (const b of cast(t).bad) t.slay(b, null, 'fall');
      t.until(() => t.room.round === i);
      const at = t.bots.map((b) => b.p.sim);
      for (const [k, a] of at.entries()) for (const b of at.slice(k + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(5);
      t.until(() => t.room.phase === Phase.Live);
    }
  });

  it('deals one impostor per four players and a detective from five on', () => {
    for (const [n, bad, detectives] of [[3, 1, 0], [4, 1, 0], [5, 1, 1], [7, 1, 1], [8, 2, 1], [10, 2, 1]] as const) {
      const t = round(n);
      expect([t.bad.length, t.detective ? 1 : 0, t.plain.length], `${n} players`).toEqual([bad, detectives, n - bad - detectives]);
      for (const b of t.bots) {
        const role = b.states.at(-1)!.players.find((p) => p.idx === b.p.idx)!.role;
        expect(role).toBe(b.p.role);
      }
    }
  });

  it('does not pick the same impostors twice in a row, and sooner or later everyone', () => {
    const t = round(6, { endSeconds: 0.1, prepSeconds: 0.1 }, 13), seen = new Set<Bot>();
    let last: Bot[] = [];
    for (let i = 0; i < 13; i++) {
      const { bad, good } = cast(t);
      expect(bad.some((b) => last.includes(b))).toBe(false);
      last = bad; bad.forEach((b) => seen.add(b));
      for (const b of bad) t.slay(b, good[0]!);
      if (i < 12) t.until(() => t.room.round === i + 2 && t.room.phase === Phase.Live, 3);
    }
    expect(seen.size).toBeGreaterThan(2);
  });

  it('is won by the impostors once nobody else is left, and by the innocents when they are gone or time is up', () => {
    const a = round(5);
    a.good.forEach((b) => a.slay(b, a.bad[0]!)); a.wait(0.1);
    expect(a.bots[0]!.got('roundEnd')).toEqual([{ k: 'roundEnd', winner: 'impostors', reason: 'elimination' }]);
    const b = round(8);
    b.slay(b.bad[0]!, b.good[0]!); b.wait(0.1);
    expect(b.room.phase).toBe(Phase.Live);
    b.slay(b.bad[1]!, null, 'fall'); b.wait(0.1);
    expect(b.bots[0]!.got('roundEnd')).toEqual([{ k: 'roundEnd', winner: 'innocents', reason: 'elimination' }]);
    const c = round(3, { impostorSeconds: 3 });
    c.until(() => c.room.phase === Phase.RoundEnd, 3);
    expect(c.bots[0]!.got('roundEnd')).toEqual([{ k: 'roundEnd', winner: 'innocents', reason: 'time' }]);
  });

  it('counts whoever leaves or stays offline as gone', () => {
    const t = round(5);
    t.room.leave(t.bad[0]!.p); t.bots.splice(t.bots.indexOf(t.bad[0]!), 1); t.wait(0.05);
    expect(t.bots[0]!.got('roundEnd')).toEqual([{ k: 'roundEnd', winner: 'innocents', reason: 'forfeit' }]);
    const u = round(5), [x, y, z, w] = u.good as [Bot, Bot, Bot, Bot];
    u.slay(x, u.bad[0]!); u.slay(y, u.bad[0]!); u.slay(z, u.bad[0]!);
    u.room.disconnect(w.p); u.wait(RECONNECT.bodySeconds - 0.5);
    expect(u.room.phase).toBe(Phase.Live);
    u.wait(1);
    expect(u.bad[0]!.got('roundEnd')).toEqual([{ k: 'roundEnd', winner: 'impostors', reason: 'elimination' }]);
  });

  it('returns to warm-up below the minimum, and holds a round while too few are online', () => {
    const t = round(3, { endSeconds: 0.2, prepSeconds: 0.5 }), [a, b, c] = t.bots as [Bot, Bot, Bot];
    t.slay(t.bad[0]!, t.good[0]!);
    t.room.disconnect(c.p);
    t.until(() => t.room.round === 2); t.wait(5);
    expect(t.room.phase).toBe(Phase.Freeze);
    expect(t.bots.every((q) => q.p.role === null)).toBe(true);
    c.seq = 0; t.room.resume(c.p, c.sink); t.until(() => t.room.phase === Phase.Live, 2);
    expect(c.p.role).not.toBeNull();
    t.room.leave(c.p); t.bots.pop(); t.wait(0.1);
    expect(t.room.phase).toBe(Phase.Warmup);
    expect([a, b].every((q) => q.p.alive && q.p.role === null)).toBe(true);
    expect(t.room.items.bodies).toHaveLength(0);
  });

  it('makes late players wait for the next round', () => {
    const t = round(4, { endSeconds: 0.2 }), late = new Bot(t.room, 'Late').join();
    t.bots.push(late); t.wait(0.5);
    expect(late.p).toMatchObject({ alive: false, role: null });
    expect(late.world).toEqual({ guns: [], crates: [], clouds: [], bodies: [] });
    expect(late.got('role')).toHaveLength(0);
    expect(t.good[0]!.sees(late)).toMatchObject({ alive: false, deployed: true, role: null });
    t.slay(t.bad[0]!, t.good[0]!);
    t.until(() => t.room.round === 2 && t.room.phase === Phase.Live);
    expect(late.p.alive).toBe(true);
    expect(late.p.role).not.toBeNull();
  });
});

describe('impostor points', () => {
  it('are paid at the end of the round', () => {
    const t = round(8), [b1, b2] = t.bad as [Bot, Bot], [g1, g2, g3, g4] = t.plain as [Bot, Bot, Bot, Bot];
    t.slay(g1, b1); // The other side.
    t.slay(g2, g3); // His own.
    t.slay(b2, g4);
    t.slay(g3, null, 'fall');
    const { x, z } = g1.p.sim; g4.put(x, z); t.tap(g4, Btn.Use);
    expect(t.bots.every((b) => b.p.score === 0)).toBe(true);
    for (const b of t.bots) for (const o of t.bots) expect(b.sees(o).score).toBe(0);
    t.slay(b1, g4); t.wait(0.2);
    expect(t.room.phase).toBe(Phase.RoundEnd);
    const score = (b: Bot): number => b.p.score;
    expect(score(b1)).toBe(points.enemy);
    expect(score(b2)).toBe(0);
    expect(score(g1)).toBe(points.win);
    expect(score(g3)).toBe(points.ally + points.win);
    expect(score(g4)).toBe(points.enemy * 2 + points.inspect + points.win);
    expect(b1.sees(g4)).toMatchObject({ score: score(g4), kills: 2 });
  });

  it('decide the match after the chosen number of rounds, and the record goes to one winner', () => {
    const t = round(4, { endSeconds: 0.1, prepSeconds: 0.1, matchEndSeconds: 0.5 }), results: MatchResult[] = [];
    t.room.onMatchEnd = (r) => results.push(r);
    const star = t.bots[2]!;
    for (let i = 1; i <= 3; i++) {
      t.until(() => t.room.round === i && t.room.phase === Phase.Live, 5);
      const { bad, good } = cast(t);
      // Whichever side the star is on wins, by their own hand.
      if (star.p.role === 'impostor') good.forEach((b) => t.slay(b, star)); else bad.forEach((b) => t.slay(b, star));
    }
    // Leaving after the last round does not undo the match.
    t.wait(0.05);
    for (const b of t.bots.filter((q) => q !== star).slice(0, 2)) { t.room.leave(b.p); t.bots.splice(t.bots.indexOf(b), 1); }
    t.until(() => t.room.phase === Phase.MatchEnd, 1);
    expect(star.got('matchEnd')).toEqual([{ k: 'matchEnd', winner: 'none', winnerIdx: star.p.idx }]);
    expect(results).toHaveLength(1);
    expect(results[0]!.players.filter((p) => p.won).map((p) => p.name)).toEqual([star.name]);
    expect(results[0]!.players.find((p) => p.name === star.name)!.kills).toBeGreaterThanOrEqual(3);
    t.until(() => t.room.phase === Phase.Warmup, 2);
    expect(star.p).toMatchObject({ score: 0, role: null });
  });
});

describe('impostor secrets', () => {
  /** Everything in an entry that could give something away. */
  const facts = ({ kills, deaths, assists, damage, headshots, score, alive, role }: RosterEntry) => ({ kills, deaths, assists, damage, headshots, score, alive, role });

  it('a bystander is told nothing about who did what to whom, whichever way the victim died', () => {
    const t = round(8), killer = t.bad[0]!, mate = t.bad[1]!, [victim, second, third, helper, by] = t.plain as [Bot, Bot, Bot, Bot, Bot];
    const others = [mate, by, t.detective!, helper];
    // Far away from it all, behind walls.
    others.forEach((b, i) => b.put(30 + i, 27));
    t.wait(0.2);
    for (const b of t.bots) { b.events.length = 0; b.states.length = 0; }

    // A fight with an assist, a headshot with a rifle, a grenade, a fire and an airstrike.
    t.room.hurt(victim.p, helper.p, { raw: 40, health: 40, armor: 5 }, 'body', 'smg', 1, 0);
    victim.p.hp = 60; victim.p.armor = 0;
    killer.put(-34, 27); victim.put(-34, 23); killer.lookAt(victim, 1.62); t.wait(0.7);
    killer.buttons = Btn.Fire; t.until(() => !victim.p.alive, 3); killer.buttons = 0;
    second.put(-26, 21.5); second.p.hp = 5;
    t.room.powers.throwNade(killer.p, { nade: 'frag', seq: 1, from: { x: -26, y: 0.1, z: 22, vx: 0, vy: 0, vz: 0, rest: true } });
    t.wait(2.2); expect(second.p.alive).toBe(false);
    third.put(-34, 10); third.p.hp = 5;
    killer.put(-34, 14); killer.aim(-34, 0, 10); t.power(killer, 'ember'); t.wait(0.5);
    expect(third.p.alive).toBe(false);
    expect(killer.p).toMatchObject({ kills: 3 });
    expect(killer.p.sim.boost).toBe(STREAK_KILLS);
    killer.p.sim.ability = 'airstrike'; killer.yaw = 0; killer.pitch = 0; t.ability(killer);
    killer.put(-20, 28); t.wait(3);

    const deaths = [victim, second, third].map((b) => b.p.idx);
    for (const b of others) {
      const who = `${b.name} (${b.p.role})`;
      // Deaths arrive only as "somebody has fallen here".
      expect(b.got('kill'), who).toEqual(deaths.map((v) => ({ k: 'kill', killer: 255, victim: v, assist: 255, w: 'unknown', head: false, dx: 0, dz: 0, secret: true })));
      for (const k of ['hit', 'hurt', 'blood', 'reveal', 'role', 'bodyFound'] as const) if (!(b === helper && k === 'hit')) expect(b.got(k), `${who}: ${k}`).toHaveLength(0);
      const kinds = new Set(b.events.map((e) => e.k));
      for (const k of ['kill', 'world', 'shot', 'reload', 'nade', 'boom', 'blast', 'power', 'ability', ...(b === helper ? ['hit'] as const : [])] as const) kinds.delete(k);
      expect([...kinds], who).toEqual([]);
      // Grenades, fire and bombs are nobody's.
      expect(b.got('nade').map((e) => e.p)).toEqual([255]);
      expect(b.got('power').map((e) => e.p)).toEqual([255]);
      expect(b.got('ability').map((e) => e.p)).toEqual([255]);
      for (const { items } of b.got('world')) {
        for (const body of items.bodies) { expect(Object.keys(body).sort()).toEqual(['found', 'id', 'victim', 'x', 'y', 'yaw', 'z']); expect(body.found).toBe(false); }
        for (const g of items.guns) expect(Object.keys(g).sort()).toEqual(['id', 'w', 'x', 'y', 'yaw', 'z']);
        for (const c of items.clouds) expect(Object.keys(c).sort()).toEqual(['from', 'id', 'kind', 'r', 'until', 'x', 'y', 'z']);
      }
      // The scoreboard stands still, and shows only the roles this player may know.
      for (const state of [...b.states, t.room.state(b.p)]) {
        for (const e of state.players) {
          const o = t.bots.find((q) => q.p.idx === e.idx)!, knows = o === b || o === t.detective || (b === mate && o === killer);
          const own = b === helper && o === b ? { damage: 40 } : {};
          expect(facts(e), `${who} about ${o.name}`).toEqual({ kills: 0, deaths: 0, assists: 0, damage: 0, headshots: 0, score: 0, alive: true, role: knows ? o.p.role : null, ...own });
        }
      }
    }
    // The dead and the killer know their own part of the story.
    expect(victim.got('kill').filter((e) => !e.secret)).toEqual([expect.objectContaining({ killer: killer.p.idx, victim: victim.p.idx, w: 'rifle', assist: 255 })]);
    expect(killer.got('kill').map((e) => [e.killer, e.victim, e.w])).toEqual([[killer.p.idx, victim.p.idx, 'rifle'], [killer.p.idx, second.p.idx, 'frag'], [killer.p.idx, third.p.idx, 'fire']]);
    expect(victim.got('hurt').every((e) => e.from === 255)).toBe(true);
    expect(killer.got('hit').length).toBeGreaterThan(0);
    // Not even the dead learn who else did what.
    expect(facts(t.room.state(victim.p).players.find((e) => e.idx === killer.p.idx)!)).toMatchObject({ kills: 0, role: null });
    expect(killer.sees(killer)).toMatchObject({ kills: 3 });
    expect(killer.sees(victim)).toMatchObject({ alive: true, deaths: 0 });
    // The assist would tell the helper that somebody they had shot is dead.
    expect(helper.p.assists).toBe(1);
    expect(t.room.state(helper.p).players.find((e) => e.idx === helper.p.idx)!.assists).toBe(0);

    // At the end everything comes out.
    t.slay(killer, by); t.slay(mate, by); t.wait(0.05);
    expect(by.got('roundEnd')).toHaveLength(1);
    expect(by.sees(killer)).toMatchObject({ role: 'impostor', kills: 3, deaths: 1, alive: false });
    expect(by.sees(victim)).toMatchObject({ role: 'innocent', deaths: 1, alive: false });
    expect(by.sees(helper).assists).toBe(1);
    expect(by.world.bodies.every((o) => o.found)).toBe(true);
  });

  it('blood is shown only to those who can see it', () => {
    const t = round(6), [killer] = t.bad as [Bot], [victim, watcher, blind] = t.plain as [Bot, Bot, Bot];
    killer.put(0, 27); victim.put(0, 24); watcher.put(6, 26); blind.put(-34, 0);
    killer.lookAt(victim); t.wait(0.5); killer.buttons = Btn.Fire; t.wait(0.1); killer.buttons = 0; t.wait(0.1);
    expect(victim.p.hp).toBeLessThan(100);
    expect(watcher.got('blood').length).toBeGreaterThan(0);
    expect(blind.got('blood')).toHaveLength(0);
  });

  it('the timing of roster updates says nothing either', () => {
    const t = round(6), by = t.plain[0]!, before = by.states.length;
    t.slay(t.plain[1]!, t.bad[0]!); t.wait(1);
    expect(by.states.length).toBe(before);
    expect(t.bad[0]!.sees(t.bad[0]!).kills).toBe(1);
  });

  it('Recon in Impostor mode shows the living, never what they are, and only to the user', () => {
    const t = round(8), [b] = t.bad as [Bot], g = t.plain[0]!;
    t.slay(t.plain[1]!, b);
    g.p.sim.ability = 'recon'; t.ability(g);
    expect(g.got('reveal')).toHaveLength(1);
    expect(g.got('reveal')[0]!.who.length).toBe(6);
    for (const q of t.bots) if (q !== g) expect(q.got('reveal')).toHaveLength(0);
  });

  it('dead or alive, somebody offline looks the same to the others', () => {
    const t = round(7), [dead, living, by] = t.plain as [Bot, Bot, Bot];
    t.slay(dead, t.bad[0]!);
    t.room.disconnect(dead.p); t.room.disconnect(living.p);
    const same = (): void => { const a = by.sees(dead), b = by.sees(living); expect({ ...a, idx: 0, name: '' }).toEqual({ ...b, idx: 0, name: '' }); };
    t.wait(1); same(); expect(by.sees(dead)).toMatchObject({ alive: true, connected: false });
    t.wait(RECONNECT.bodySeconds); same(); expect(by.sees(living)).toMatchObject({ alive: false, connected: false, role: null });
    for (const b of [dead, living]) { b.seq = 0; t.room.resume(b.p, b.sink); }
    t.wait(1); same();
    // Neither plays on, and both are reminded of their role.
    expect([dead.p.alive, living.p.alive]).toEqual([false, false]);
    expect(living.got('role').at(-1)).toEqual({ k: 'role', role: 'innocent', mates: [] });
  });

  it('somebody who reconnects gets their role, their mates and the world back', () => {
    const t = round(8), [a, b] = t.bad as [Bot, Bot];
    t.slay(t.plain[0]!, a);
    t.room.disconnect(a.p); t.wait(1); a.events.length = 0; a.seq = 0;
    t.room.resume(a.p, a.sink); t.wait(0.2);
    expect(a.p.alive).toBe(true);
    expect(a.got('role')).toEqual([{ k: 'role', role: 'impostor', mates: [b.p.idx] }]);
    expect(a.world.bodies).toHaveLength(1);
    expect(a.sees(b).role).toBe('impostor');
  });

  it('mates are named to impostors only', () => {
    const t = party(8, { mode: 'impostor' });
    t.slay(cast(t).bad[0]!, null, 'fall'); t.slay(cast(t).bad[1]!, null, 'fall');
    t.bots.forEach((b) => { b.events.length = 0; });
    t.until(() => t.room.round === 2 && t.room.phase === Phase.Live);
    const { bad, good } = cast(t);
    expect(bad[0]!.got('role')).toEqual([{ k: 'role', role: 'impostor', mates: [bad[1]!.p.idx] }]);
    for (const g of good) expect(g.got('role')).toEqual([{ k: 'role', role: g.p.role, mates: [] }]);
  });
});

describe('bodies', () => {
  const setup = () => {
    const t = round(8), killer = t.bad[0]!, victim = t.plain[0]!, finder = t.plain[1]!;
    killer.put(-34, 0); victim.put(0, 26); finder.put(1, 25);
    victim.p.sim.primary = null; victim.p.sim.secondary = null;
    t.slay(victim, killer); t.wait(0.1);
    return { ...t, killer, victim, finder };
  };

  it('are found with the Use key by somebody close, which tells everyone who it was', () => {
    const t = setup(), { victim, finder, killer } = t, by = t.plain[2]!;
    expect(by.world.bodies).toEqual([expect.objectContaining({ victim: victim.p.idx, x: 0, z: 26, y: 0, found: false })]);
    by.put(6, 26); t.tap(by, Btn.Use);
    expect(by.got('bodyFound')).toHaveLength(0);
    const said: GameEvent = { k: 'bodyFound', by: finder.p.idx, victim: victim.p.idx, name: victim.p.name, role: 'innocent', clue: '' };
    t.tap(finder, Btn.Use);
    for (const b of t.bots) {
      expect(b.got('bodyFound')).toEqual([said]);
      expect(b.sees(victim)).toMatchObject({ alive: false, role: 'innocent' });
      if (b !== victim) expect(b.sees(victim).deaths).toBe(0);
      if (b !== killer) expect(b.sees(killer).kills).toBe(0);
      expect(b.world.bodies[0]!.found).toBe(true);
    }
    // Once is enough.
    t.tap(finder, Btn.Use);
    expect(by.got('bodyFound')).toHaveLength(1);
  });

  it('give a detective a clue, and only the detective who looks', () => {
    const t = setup(), d = t.detective!;
    t.wait(5);
    t.room.items.bodies[0]!.death = { cause: 'carbine', tick: t.room.tick - 23 * 60, distance: 30.7 };
    d.put(1, 26); t.tap(d, Btn.Use);
    expect(d.got('bodyFound')[0]!.clue).toBe('Killed 23 s ago with the Kestrel SD, from 31 m away');
    for (const b of t.bots) if (b !== d) expect(b.got('bodyFound')[0]!.clue).toBe('');
    for (const [cause, text] of [['fall', /^Died \d+ s ago from a fall$/], ['frag', /by a frag grenade$/], ['fire', /by fire$/], ['airstrike', /by an airstrike$/], ['knife', /with a knife$/]] as const) {
      const v = t.bots.find((b) => b.p.alive && b !== d && b !== t.killer)!;
      v.put(20, 26); t.slay(v, cause === 'fall' ? null : t.killer, cause);
      d.put(19, 26); t.tap(d, Btn.Use);
      expect(d.got('bodyFound').at(-1)!.clue).toMatch(text);
    }
  });

  it('stay when the victim leaves, and their number is not given to a newcomer', () => {
    const t = setup(), { victim, finder } = t, by = t.plain[2]!;
    t.room.leave(victim.p); t.bots.splice(t.bots.indexOf(victim), 1);
    const late = new Bot(t.room, 'Late').join(); t.bots.push(late); t.wait(0.2);
    expect(late.p.idx).not.toBe(victim.p.idx);
    expect(late.world.bodies).toHaveLength(1);
    t.tap(finder, Btn.Use);
    expect(by.got('bodyFound')).toEqual([expect.objectContaining({ victim: victim.p.idx, role: 'innocent' })]);
    // Only when every other number is taken does the body make room.
    t.bots.push(new Bot(t.room, 'Ninth').join(), new Bot(t.room, 'Tenth').join()); t.wait(0.1);
    expect(new Set(t.bots.map((b) => b.p.idx)).size).toBe(10);
    expect(t.bots.at(-1)!.p.idx).toBe(victim.p.idx);
    expect(by.world.bodies).toHaveLength(0);
  });

  it('are gone in the next round, and in warm-up there are none', () => {
    const t = setup();
    t.bad.forEach((b) => t.slay(b, t.finder)); t.wait(0.05);
    expect(t.finder.world.bodies).toHaveLength(3);
    t.until(() => t.room.round === 2);
    expect(t.finder.world.bodies).toHaveLength(0);
    const room = new Room('I', { ...base, mode: 'impostor' }, calm), a = new Bot(room, 'A').join();
    run(room, 0.5, [a]);
    room.hurt(a.p, null, { raw: 999, health: 999, armor: 0 }, 'legs', 'fall', 0, 0);
    run(room, 0.1, [a]);
    expect(a.world.bodies).toHaveLength(0);
    expect(a.got('kill')[0]!.secret).toBeUndefined();
  });

  it('the killer\'s own streak grows with any kill, friend or foe', () => {
    const t = round(8), g = t.plain[0]!;
    t.slay(t.plain[1]!, g); t.slay(t.bad[0]!, g);
    expect(g.p.sim.boost).toBe(2);
  });
});
