import { describe, expect, it } from 'vitest';
import {
  bodyHeight, Btn, decodeSnapshot, moveAxis, Phase, TICK_RATE,
  type GameEvent, type RoomOptions, type Snapshot, type Team,
} from '@strike/shared';
import type { Player, Sink } from '../src/game/player.ts';
import { Room, type MatchResult, type Rules } from '../src/game/room.ts';
import { RoomManager, sanitizeOptions } from '../src/game/manager.ts';

const base: RoomOptions = { name: 'T', isPrivate: false, map: 'industrial', mode: 'bomb', maxPlayers: 10, roundsToWin: 3, dmMinutes: 3 };
const quick: Partial<Rules> = { freezeSeconds: 0.2, liveSeconds: 8, bombSeconds: 4, endSeconds: 0.2, matchEndSeconds: 0.5, warmupCountdownSeconds: 0.2, plantSeconds: 0.5, defuseSeconds: 0.5 };

/** A scripted participant: feeds commands in, collects everything the server sends back. */
class Bot {
  events: GameEvent[] = [];
  snap: Snapshot | null = null;
  buttons = 0; yaw = 0; pitch = 0; seq = 0;
  p!: Player;
  readonly sink: Sink = {
    send: (event, ...args) => { if (event === 'ev') this.events.push(...(args[0] as unknown as GameEvent[])); },
    sendVolatile: (_event, ...args) => { this.snap = decodeSnapshot(args[0] as unknown as ArrayBuffer); },
  };
  constructor(readonly room: Room, readonly name: string) {}
  join(team?: Team): this {
    this.p = this.room.join(`guest-${this.name}`, this.name, this.sink)!;
    if (team) this.room.setTeam(this.p, team);
    this.room.deploy(this.p);
    return this;
  }
  send(): void {
    this.p.enqueue([{ seq: ++this.seq, buttons: this.buttons, yaw: this.yaw, pitch: this.pitch, viewTick: this.room.tick }]);
  }
  put(x: number, z: number, y = 0): void { Object.assign(this.p.sim, { x, y, z, vx: 0, vy: 0, vz: 0, grounded: true }); }
  lookAt(o: Bot, height = 1.2): void {
    const dx = o.p.sim.x - this.p.sim.x, dz = o.p.sim.z - this.p.sim.z;
    this.yaw = Math.atan2(-dx, -dz);
    this.pitch = Math.atan2(o.p.sim.y + height - (this.p.sim.y + 1.64), Math.hypot(dx, dz));
  }
  got(k: GameEvent['k']): GameEvent[] { return this.events.filter((e) => e.k === k); }
}

function run(room: Room, seconds: number, bots: Bot[], each?: () => void): void {
  for (let i = 0; i < seconds * TICK_RATE; i++) { each?.(); for (const b of bots) if (b.p.connected) b.send(); room.step(); }
}
function until(room: Room, bots: Bot[], cond: () => boolean, max = 30): void {
  for (let i = 0; i < max * TICK_RATE; i++) { if (cond()) return; for (const b of bots) if (b.p.connected) b.send(); room.step(); }
  throw new Error('condition never met');
}

function duel(rules: Partial<Rules> = quick, opts: Partial<RoomOptions> = {}) {
  const room = new Room('TEST', { ...base, ...opts }, rules);
  const a = new Bot(room, 'Ana').join('attackers'), d = new Bot(room, 'Dan').join('defenders');
  const bots = [a, d];
  return { room, a, d, bots, live: () => until(room, bots, () => room.phase === Phase.Live) };
}

describe('bomb mode', () => {
  it('stays in warm-up alone and starts when both sides are present', () => {
    const room = new Room('T', base, quick);
    const a = new Bot(room, 'Solo').join('attackers');
    run(room, 1, [a]);
    expect(room.phase).toBe(Phase.Warmup);
    expect(a.p.alive).toBe(true);
    const d = new Bot(room, 'Two').join('defenders');
    until(room, [a, d], () => room.phase === Phase.Live);
    expect(room.round).toBe(1);
  });

  it('freezes players in place until the round goes live', () => {
    const { room, a, bots } = duel({ ...quick, freezeSeconds: 1 });
    until(room, bots, () => room.phase === Phase.Freeze);
    a.buttons = Btn.Forward | Btn.Fire;
    const z = a.p.sim.z;
    run(room, 0.7, bots);
    expect(a.p.sim.z).toBeCloseTo(z, 3);
    expect(a.p.sim.mag[0]).toBe(30);
    run(room, 1, bots);
    expect(a.p.sim.z).toBeLessThan(z - 1);
  });

  it('plants, explodes and scores for the attackers', () => {
    const { room, a, d, bots, live } = duel();
    live();
    a.put(25, -14); a.buttons = Btn.Use;
    until(room, bots, () => room.phase === Phase.Planted);
    expect(a.got('bombPlanted')).toEqual([{ k: 'bombPlanted', p: a.p.idx, site: 'A' }]);
    a.buttons = 0; a.put(0, 26);
    until(room, bots, () => room.scoreA === 1);
    expect(d.got('bombExploded')).toHaveLength(1);
    expect(d.got('roundEnd')[0]).toMatchObject({ winner: 'attackers', reason: 'exploded' });
  });

  it('cannot plant outside a site and restarts progress when released', () => {
    const { room, a, bots, live } = duel();
    live();
    a.buttons = Btn.Use;
    run(room, 1, bots);
    expect(room.phase).toBe(Phase.Live);
    a.put(-27, -13.4);
    run(room, 0.3, bots); a.buttons = 0; run(room, 0.1, bots); a.buttons = Btn.Use; run(room, 0.35, bots);
    expect(room.phase).toBe(Phase.Live);
    run(room, 0.3, bots);
    expect(room.phase).toBe(Phase.Planted);
  });

  it('lets a defender defuse at the charge only', () => {
    const { room, a, d, bots, live } = duel();
    live();
    a.put(25, -14); a.buttons = Btn.Use;
    until(room, bots, () => room.phase === Phase.Planted);
    a.buttons = 0; a.put(0, 26);
    d.buttons = Btn.Use;
    run(room, 0.8, bots);
    expect(room.phase).toBe(Phase.Planted);
    d.put(25.8, -14);
    until(room, bots, () => room.scoreD === 1, 2);
    expect(a.got('roundEnd')[0]).toMatchObject({ winner: 'defenders', reason: 'defused' });
  });

  it('gives the round to the defenders when time runs out', () => {
    const { room, a, bots, live } = duel({ ...quick, liveSeconds: 1 });
    live();
    until(room, bots, () => room.scoreD === 1, 2);
    expect(a.got('roundEnd')[0]).toMatchObject({ reason: 'time' });
  });

  it('keeps the round going when the last attacker dies after planting', () => {
    const { room, a, d, bots, live } = duel();
    live();
    a.put(25, -14); a.buttons = Btn.Use;
    until(room, bots, () => room.phase === Phase.Planted);
    a.buttons = 0;
    d.put(25, -13.1); d.lookAt(a); a.p.hp = 5; a.p.armor = 0;
    d.buttons = Btn.Fire;
    until(room, bots, () => !a.p.alive, 2);
    d.buttons = 0;
    run(room, 0.5, bots);
    expect(room.phase).toBe(Phase.Planted);
  });

  it('drops the charge on death or on G, and only attackers pick it up', () => {
    const { room, a, d, bots, live } = duel();
    live();
    a.buttons = Btn.Drop; run(room, 0.05, bots); a.buttons = 0;
    run(room, 0.1, bots);
    expect(a.snap!.bomb.state).toBe(2);
    const { x, z } = a.snap!.bomb;
    d.put(x, z + 0.2); run(room, 0.3, bots);
    expect(a.snap!.bomb.state).toBe(2);
    d.put(0, -26); run(room, 1.6, bots);
    a.put(x, z); run(room, 0.2, bots);
    expect(a.snap!.bomb).toMatchObject({ state: 1, carrier: a.p.idx });
    // Defenders are told it is carried, never by whom or where.
    expect(d.snap!.bomb).toMatchObject({ state: 1, carrier: 255, x: 0, z: 0 });
  });

  it('swaps sides once, then ends the match and reports the result', () => {
    const { room, a, d, bots } = duel();
    const results: MatchResult[] = [];
    room.onMatchEnd = (r) => results.push(r);
    // A new setting is for the next match: it must not move the side swap of this one.
    until(room, bots, () => room.round === 1);
    room.configure({ ...room.options, roundsToWin: 8 });
    expect(room.state()).toMatchObject({ goal: 3, roundsToWin: 8 });
    const sides: string[] = [];
    let seen = 0;
    until(room, bots, () => {
      if (room.phase === Phase.Live && room.round !== seen) {
        seen = room.round; sides.push(a.p.team);
        // Whoever is on the attacking side eliminates the other.
        const [att, def] = a.p.team === 'attackers' ? [a, d] : [d, a];
        def.p.hp = 1; def.p.armor = 0; att.put(0, 20.4 - 2); def.put(0, 17.2); att.lookAt(def); att.buttons = Btn.Fire; def.buttons = 0;
      }
      return room.phase === Phase.MatchEnd;
    }, 60);
    expect(sides).toEqual(['attackers', 'attackers', 'defenders', 'defenders', 'defenders'].slice(0, sides.length));
    expect(sides).toContain('defenders');
    expect(a.got('matchEnd')).toHaveLength(1);
    expect(results).toHaveLength(1);
    expect(results[0]!.players.filter((p) => p.won)).toHaveLength(1);
    until(room, bots, () => room.phase !== Phase.MatchEnd, 2);
    expect(room.scoreA + room.scoreD).toBe(0);
  });

  it('finishes a decided match even if the losing side leaves during the last round end', () => {
    const { room, a, d, bots, live } = duel();
    const results: MatchResult[] = [];
    room.onMatchEnd = (r) => results.push(r);
    live();
    room.scoreA = 2; d.p.hp = 0; d.p.alive = false;
    until(room, bots, () => room.phase === Phase.RoundEnd, 1);
    room.leave(d.p);
    until(room, [a], () => room.phase === Phase.MatchEnd, 1);
    expect(results[0]!.players).toMatchObject([{ name: 'Ana', won: true }]);
    until(room, [a], () => room.phase === Phase.Warmup, 2);
  });

  it('ignores a plant that would complete after the round was decided', () => {
    const { room, a, bots, live } = duel({ ...quick, liveSeconds: 1 });
    live();
    a.put(25, -14);
    run(room, 0.55, bots);
    a.buttons = Btn.Use;
    // The planter's packets stop just before time runs out, so the last known state is "still planting".
    while (room.phase === Phase.Live) { if (a.p.queue.length < 3 && room.tick % 2) a.send(); room.step(); }
    for (let i = 0; i < 10; i++) room.step();
    expect(room.phase).not.toBe(Phase.Planted);
    expect(room.scoreA + room.scoreD).toBe(1);
  });

  it('never leaves the charge where nobody can reach it', () => {
    // Both spots on the desert map have a gap narrower than a player right in front of the thrower.
    for (const [x, z, yaw] of [[4, -29.64, -Math.PI / 2], [-30.06, 22.5, -Math.PI / 2]] as const) {
      const { room, a, bots, live } = duel(quick, { map: 'desert' });
      live();
      a.put(x, z); a.yaw = yaw; a.buttons = Btn.Drop; run(room, 0.05, bots); a.buttons = 0; run(room, 0.1, bots);
      const { state, x: bx, y: by, z: bz } = a.snap!.bomb;
      expect(state).toBe(2);
      // A crouched player walking straight at it from where the thrower stood gets within pick-up range.
      const p = { x, y: by, z };
      moveAxis(room.map.move, p, bodyHeight(1), 'x', bx - x); moveAxis(room.map.move, p, bodyHeight(1), 'z', bz - z);
      expect(Math.hypot(p.x - bx, p.z - bz)).toBeLessThan(1.3);
    }
  });

  it('refuses to unbalance teams and auto-assigns the smaller one', () => {
    const room = new Room('T', base, quick);
    const a = new Bot(room, 'A').join('attackers'), b = new Bot(room, 'B').join();
    expect(b.p.team).toBe('defenders');
    expect(room.setTeam(b.p, 'attackers')).toMatch(/more players/);
    expect(a.p.team).toBe('attackers');
  });
});

describe('combat', () => {
  const setup = () => {
    const x = duel({ ...quick, liveSeconds: 60 });
    x.live();
    x.a.put(0, 26.5); x.d.put(0, 23);
    run(x.room, 0.8, x.bots);
    return x;
  };

  it('applies damage, armor, blood and kill credit', () => {
    const { room, a, d, bots } = setup();
    a.lookAt(d); a.buttons = Btn.Fire | Btn.Ads;
    until(room, bots, () => !d.p.alive, 3);
    expect(a.p.kills).toBe(1);
    expect(d.p.deaths).toBe(1);
    expect(a.p.damage).toBe(100);
    const hits = a.got('hit') as Extract<GameEvent, { k: 'hit' }>[];
    expect(hits.reduce((n, h) => n + h.dmg, 0)).toBe(100);
    expect(hits.at(-1)!.kill).toBe(true);
    expect(d.got('hurt').length).toBe(hits.length);
    expect(d.got('kill')[0]).toMatchObject({ killer: a.p.idx, victim: d.p.idx, w: 'rifle' });
    expect(d.got('shot').length).toBeGreaterThanOrEqual(hits.length);
  });

  it('does not hurt teammates or shoot through walls', () => {
    const { room, a, d, bots } = setup();
    const mate = new Bot(room, 'Mate').join('attackers');
    bots.push(mate);
    mate.p.alive = true; mate.p.hp = 100; mate.put(0, 24.6); d.put(0, -26);
    a.lookAt(d); a.pitch = 0; a.buttons = Btn.Fire;
    run(room, 1, bots);
    expect(mate.p.hp).toBe(100);
    expect(d.p.hp).toBe(100);
  });

  it('compensates for latency by rewinding targets, within a limit', () => {
    const fire = (behindTicks: number): boolean => {
      const { room, a, d, bots } = setup();
      a.p.sim.ads = 1; a.lookAt(d);
      run(room, 0.1, bots);
      // The target steps aside; the shooter still sees the old position.
      d.put(5, 23);
      for (let i = 0; i < behindTicks; i++) { a.send(); d.send(); room.step(); }
      a.p.queue = [];
      for (let i = 0; i < 6; i++) {
        a.p.enqueue([{ seq: ++a.seq, buttons: Btn.Fire | Btn.Ads, yaw: a.yaw, pitch: a.pitch, viewTick: room.tick - behindTicks - 3 - i }]);
        room.step();
      }
      return d.p.hp < 100;
    };
    expect(fire(9)).toBe(true);
    expect(fire(40)).toBe(false);
  });

  it('backstabs with the knife but not from across the yard', () => {
    const { room, a, d, bots } = setup();
    a.buttons = Btn.Slot3; run(room, 0.5, bots);
    d.yaw = 0; a.put(0, 24.2); a.lookAt(d); a.buttons = Btn.Ads;
    run(room, 0.2, bots);
    expect(d.p.alive).toBe(false);
    const y = setup();
    y.a.buttons = Btn.Slot3; run(y.room, 0.5, y.bots);
    y.a.lookAt(y.d); y.a.buttons = Btn.Fire; run(y.room, 1, y.bots);
    expect(y.d.p.hp).toBe(100);
  });
});

describe('cheating and connection problems', () => {
  it('gains no speed from sending extra commands', () => {
    const { room, a, d, bots, live } = duel({ ...quick, liveSeconds: 60 });
    live();
    const dist = (perTick: number): number => {
      a.put(-6, 28); a.yaw = -Math.PI / 2; a.buttons = Btn.Forward; a.p.credit = 0; a.p.queue = [];
      const x = a.p.sim.x;
      for (let i = 0; i < 90; i++) { for (let k = 0; k < perTick; k++) a.send(); d.send(); room.step(); }
      return a.p.sim.x - x;
    };
    const fair = dist(1), cheat = dist(4);
    expect(fair).toBeGreaterThan(6);
    expect(cheat).toBeLessThan(fair * 1.1);
    void bots;
  });

  it('gains nothing from resuming over and over or from saving commands up', () => {
    const { room, a, d, live } = duel({ ...quick, liveSeconds: 60 });
    live();
    const dist = (ticks: number, each: (i: number) => void): number => {
      a.put(-6, 28); a.yaw = -Math.PI / 2; a.buttons = Btn.Forward; a.p.queue = [];
      const x = a.p.sim.x;
      for (let i = 0; i < ticks; i++) { each(i); d.send(); room.step(); }
      return a.p.sim.x - x;
    };
    const fair = dist(120, () => a.send());
    const cheat = dist(120, (i) => { if (i % 10 === 0) room.resume(a.p, a.sink); for (let k = 0; k < 4; k++) a.send(); });
    expect(cheat).toBeLessThan(fair * 1.25);
    // Half a minute of normal play, then forty commands in one go.
    dist(1800, () => a.send());
    const burst = dist(15, (i) => { if (i === 0) for (let k = 0; k < 40; k++) a.send(); });
    expect(burst).toBeLessThan(2.4);
  });

  it('does not let an expired session remove whoever took its seat', () => {
    const room = new Room('T', base, quick);
    const a = new Bot(room, 'A').join(), old = new Bot(room, 'Old').join();
    room.disconnect(old.p);
    run(room, 91, [a]);
    const next = new Bot(room, 'New').join();
    expect(next.p.idx).toBe(old.p.idx);
    room.leave(old.p); room.disconnect(old.p);
    expect(room.players.get(next.p.idx)).toBe(next.p);
    expect(next.p.connected).toBe(true);
  });

  it('keeps the body briefly, holds the slot, and restores it on return', () => {
    const { room, a, d, bots, live } = duel({ ...quick, liveSeconds: 60 });
    live();
    d.p.kills = 7;
    room.disconnect(d.p);
    run(room, 3, bots);
    expect(d.p.alive).toBe(true);
    room.resume(d.p, d.sink); d.seq = 0;
    d.buttons = Btn.Forward; d.yaw = Math.PI;
    const z = d.p.sim.z;
    run(room, 0.6, bots);
    expect(d.p.sim.z).not.toBeCloseTo(z, 1);
    room.disconnect(d.p);
    run(room, 9, bots);
    expect(d.p.alive).toBe(false);
    // The next round waits for the missing side instead of handing out free wins.
    const total = room.scoreA + room.scoreD;
    run(room, 5, bots);
    expect(room.scoreA + room.scoreD).toBe(total);
    expect(room.phase).toBe(Phase.Freeze);
    room.resume(d.p, d.sink); d.seq = 0;
    run(room, 1, bots);
    expect(d.p.alive).toBe(true);
    expect(d.p.kills).toBe(7);
    room.disconnect(d.p);
    run(room, 92, bots);
    expect(room.players.has(d.p.idx)).toBe(false);
    expect(room.phase).toBe(Phase.Warmup);
    void a;
  });

  it('hands the host role over and hides enemy health', () => {
    const { room, a, d, bots } = duel();
    run(room, 0.5, bots);
    expect(room.hostIdx).toBe(a.p.idx);
    expect(d.snap!.others.find((o) => o.idx === a.p.idx)!.hp).toBe(255);
    room.leave(a.p);
    expect(room.hostIdx).toBe(d.p.idx);
  });
});

describe('deathmatch', () => {
  it('is free-for-all, respawns, protects, and ends on time with a winner', () => {
    const room = new Room('DM', { ...base, mode: 'deathmatch' }, { ...quick, dmSeconds: 8 });
    const a = new Bot(room, 'A').join(), b = new Bot(room, 'B').join(), bots = [a, b];
    until(room, bots, () => room.phase === Phase.Live);
    expect(a.p.team).toBe('none');
    run(room, 1.7, bots);
    a.put(0, 26.5); b.put(0, 23); b.p.hp = 1; b.p.armor = 0;
    a.lookAt(b); a.buttons = Btn.Fire;
    until(room, bots, () => !b.p.alive, 2);
    a.buttons = 0;
    run(room, 0.05, bots); // The next snapshot carries it.
    expect(b.snap!.self!.respawn).toBeGreaterThan(0);
    until(room, bots, () => b.p.alive, 4);
    run(room, 0.1, bots);
    expect(b.snap!.self!.shielded).toBe(true);
    until(room, bots, () => room.phase === Phase.MatchEnd, 10);
    expect(a.got('matchEnd')[0]).toMatchObject({ winnerIdx: a.p.idx });
  });
});

describe('room manager', () => {
  it('sanitizes options, lists only public rooms and isolates crashes', () => {
    expect(sanitizeOptions({ name: '<x>', maxPlayers: 900, map: '../etc', mode: 1, roundsToWin: 4 }))
      .toEqual({ name: 'x', isPrivate: false, map: 'industrial', mode: 'bomb', maxPlayers: 10, roundsToWin: 5, dmMinutes: 5 });
    const m = new RoomManager(3);
    const open = m.create({ ...base })!, hidden = m.create({ ...base, isPrivate: true })!;
    new Bot(open, 'x').join(); new Bot(hidden, 'y').join();
    expect(m.list().map((r) => r.code)).toEqual([open.code]);
    expect(m.quick()).toBe(open);
    m.create(base);
    expect(m.create(base)).toBeNull();
  });

  it('gives up abandoned rooms before turning anyone away', () => {
    const m = new RoomManager(2);
    const used = m.create(base)!, left = m.create(base)!;
    new Bot(used, 'x').join();
    const gone = new Bot(left, 'y').join();
    left.disconnect(gone.p);
    expect(m.create(base)).not.toBeNull();
    expect([...m.rooms.keys()]).toContain(used.code);
    expect([...m.rooms.keys()]).not.toContain(left.code);
    expect(sanitizeOptions({ name: "SixteenLettersXX's room" }).name).toBe("SixteenLettersXX's room");
  });
});
