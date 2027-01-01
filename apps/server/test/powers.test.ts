import { describe, expect, it } from 'vitest';
import {
  ABILITIES, AEGIS, AIRSTRIKE, Btn, CollisionWorld, EMBER, FLASH, NADES, Phase, SMOKE, STREAK_KILLS, stepProjectile, TICK_RATE,
  type NadeId, type Projectile,
} from '@strike/shared';
import { Bot, party, quick, type Party } from './bot.ts';

/** Leave a grenade lying at a spot, thrown by somebody a moment ago, and wait until it has gone off. */
function set(t: Party, by: Bot, kind: NadeId, x: number, z: number, y = 0.1): void {
  t.room.powers.throwNade(by.p, { nade: kind, seq: 1, from: { x, y, z, vx: 0, vy: 0, vz: 0, rest: true } });
  t.wait(NADES[kind].fuse + 0.05);
}
const hp = (...bots: Bot[]): number[] => bots.map((b) => b.p.hp);

describe('grenades', () => {
  it('leave the hand on the server, are announced to everyone, and fly the same way on both sides', () => {
    const t = party(2, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    a.put(0, 28); a.yaw = 0.3; a.pitch = 0.3;
    t.tap(a, Btn.Nade);
    t.until(() => b.got('nade').length > 0, 1);
    const e = b.got('nade')[0]!;
    expect(a.got('nade')).toEqual([e]);
    expect(e).toMatchObject({ n: 'frag', p: a.p.idx });
    expect(e.seq).toBeLessThanOrEqual(a.seq);
    // A client stepping the announced flight ends up exactly where the server says it went off.
    const mine: Projectile = { x: e.o[0], y: e.o[1], z: e.o[2], vx: e.v[0], vy: e.v[1], vz: e.v[2], rest: false };
    const world = new CollisionWorld(t.room.map.def.boxes);
    for (let i = 0; i < NADES.frag.fuse * TICK_RATE; i++) stepProjectile(world, mine);
    t.until(() => b.got('boom').length > 0, 3);
    expect(t.room.tick - e.t).toBe(NADES.frag.fuse * TICK_RATE);
    const boom = b.got('boom')[0]!;
    expect(boom).toMatchObject({ id: e.id, n: 'frag' });
    expect(Math.hypot(boom.at[0] - mine.x, boom.at[1] - mine.y, boom.at[2] - mine.z)).toBeLessThan(0.02);
    expect(Math.hypot(boom.at[0] - a.p.sim.x, boom.at[2] - a.p.sim.z)).toBeGreaterThan(8);
    expect(a.p.sim.nades).toEqual([0, 1, 1]);
  });

  it('a frag hurts whoever is in the open, less with distance, and nobody behind a wall', () => {
    const t = party(4, { mode: 'deathmatch' }), [a, near, far, behind] = t.bots as [Bot, Bot, Bot, Bot];
    a.put(-34, 0);
    near.put(-14.8, 20); far.put(-11.8, 20.5); behind.put(-17.9, 20);
    for (const b of [near, far, behind]) b.p.armor = 0;
    set(t, a, 'frag', -16.4, 20);
    expect(hp(behind)).toEqual([100]);
    expect(near.p.alive).toBe(false);
    expect(far.p.hp).toBeGreaterThan(20); expect(far.p.hp).toBeLessThan(75);
    expect(near.got('kill')[0]).toMatchObject({ killer: a.p.idx, victim: near.p.idx, w: 'frag', head: false });
    // Armor takes part of it.
    far.p.hp = 100; far.p.armor = 100;
    const bare = 100 - hp(far)[0]!;
    set(t, a, 'frag', -16.4, 20);
    expect(100 - far.p.hp).toBeGreaterThan(bare);
    expect(far.p.armor).toBeLessThan(100);
  });

  it('low cover stops a frag on the ground, unless some part of the body sticks out', () => {
    const t = party(2, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    a.put(-34, 0);
    // A concrete barrier 0.95 m high, with the grenade right in front of it and the player right behind.
    b.put(6.4, 17.8);
    set(t, a, 'frag', 6.4, 16.5);
    expect(b.p.hp).toBe(100);
    // From further away it sees the head over the top.
    set(t, a, 'frag', 6.4, 12);
    expect(b.p.hp).toBeLessThan(100);
  });

  it('a frag hurts the thrower and enemies but never teammates', () => {
    const t = party(4, { mode: 'hotspot' }), [a, d, mate] = t.bots as [Bot, Bot, Bot];
    a.put(0, 27); mate.put(1, 24); d.put(-1, 24);
    for (const b of [a, d, mate]) b.p.armor = 0;
    set(t, a, 'frag', 0, 24.5);
    expect(mate.p.hp).toBe(100);
    expect(d.p.alive).toBe(false);
    // Three metres away, at a reduced share.
    expect(a.p.hp).toBeGreaterThan(40); expect(a.p.hp).toBeLessThan(70);
    expect(a.got('hit').map((h) => h.victim)).toEqual([d.p.idx]);
    expect(a.got('hurt')).toHaveLength(1);
  });

  it('killing yourself is nobody\'s kill', () => {
    const t = party(3, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    a.put(0, 27); a.p.hp = 10; a.p.kills = 0;
    set(t, a, 'frag', 0, 26.5);
    expect(a.p).toMatchObject({ alive: false, kills: 0, deaths: 1 });
    expect(b.got('kill')).toEqual([expect.objectContaining({ killer: 255, victim: a.p.idx, w: 'frag' })]);
    expect(a.got('hit')).toHaveLength(0);
    expect(a.p.sim.boost).toBe(0);
  });

  it('a flash blinds whoever looks at it, hardly anyone else, and nobody behind a wall', () => {
    const t = party(5, { mode: 'hotspot' }), [thrower, foe, mate, away, hidden] = t.bots as [Bot, Bot, Bot, Bot, Bot];
    for (const [i, b] of [thrower, foe, mate].entries()) { b.put(-2 + i, 28); b.yaw = 0; b.pitch = 0; }
    away.put(3, 28); away.yaw = Math.PI;
    hidden.put(0, 6); hidden.yaw = Math.PI;
    set(t, thrower, 'flash', 0, 24, 1.5);
    for (const b of [thrower, foe, mate]) {
      expect(b.got('flashed'), b.name).toHaveLength(1);
      expect(b.got('flashed')[0]!.amount).toBeGreaterThan(0.8);
      expect(b.got('flashed')[0]!.seconds).toBeGreaterThan(FLASH.seconds * 0.8);
    }
    expect(away.got('flashed')[0]!.seconds).toBeLessThan(0.5);
    expect(hidden.got('flashed')).toHaveLength(0);
    expect(hp(...t.bots)).toEqual([100, 100, 100, 100, 100]);
    // Further away it is weaker.
    const close = foe.got('flashed')[0]!.amount;
    foe.put(16, 28); foe.aim(-4, 1.5, 28); foe.events.length = 0;
    set(t, thrower, 'flash', -4, 28, 1.5);
    expect(foe.got('flashed')[0]!.amount).toBeLessThan(close - 0.2);
  });

  it('a smoke leaves a cloud on the floor that goes away by itself', () => {
    const t = party(2, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    set(t, a, 'smoke', 0, 27, 2);
    const cloud = b.world.clouds[0]!;
    expect(cloud).toMatchObject({ kind: 'smoke', x: 0, y: 0, z: 27, r: SMOKE.radius });
    expect(cloud.until - cloud.from).toBe(SMOKE.seconds * TICK_RATE);
    expect(Object.keys(cloud).sort()).toEqual(['from', 'id', 'kind', 'r', 'until', 'x', 'y', 'z']);
    t.wait(SMOKE.seconds);
    expect(b.world.clouds).toEqual([]);
  });

  it('cannot be thrown while frozen, and what is in the air does not reach the next round', () => {
    const t = party(2, { mode: 'bomb' }, { endSeconds: 0.2, freezeSeconds: 1 }), [a, d] = t.bots as [Bot, Bot];
    a.put(0, 27); d.put(0, 24);
    a.p.sim.boost = STREAK_KILLS; a.p.sim.ability = 'airstrike'; a.aim(8, 0, -27);
    t.tap(a, Btn.Ability);
    t.room.powers.throwNade(a.p, { nade: 'frag', seq: 1, from: { x: 8, y: 0.1, z: -24, vx: 0, vy: 0, vz: 0, rest: true } });
    t.room.items.addCloud('fire', { x: 8, y: 0, z: -24 }, 40, 60, t.room.source(a.p));
    t.slay(d, a);
    t.until(() => t.room.phase === Phase.RoundEnd);
    t.until(() => t.room.phase === Phase.Freeze);
    expect(d.world.clouds).toEqual([]);
    d.events.length = 0;
    a.buttons = Btn.Nade | Btn.Ability | Btn.Power;
    t.wait(3);
    expect(t.room.phase).toBe(Phase.Live);
    expect(d.got('boom')).toHaveLength(0);
    expect(d.got('blast')).toHaveLength(0);
    expect(d.p.hp).toBe(100);
    expect(d.got('nade')).toHaveLength(0);
  });

  it('go off without harm to anyone\'s record after the thrower left, and never credit the next owner of the seat', () => {
    const t = party(4, { mode: 'hotspot' }), [a, d, mate] = t.bots as [Bot, Bot, Bot];
    d.put(0, 24); mate.put(1, 24);
    t.room.hurt(d.p, a.p, { raw: 80, health: 80, armor: 0 }, 'body', 'rifle', 1, 0);
    t.room.powers.throwNade(a.p, { nade: 'frag', seq: 1, from: { x: 0, y: 0.1, z: 25, vx: 0, vy: 0, vz: 0, rest: true } });
    t.room.items.addCloud('fire', { x: -8, y: 0, z: 27 }, EMBER.radius, 6, t.room.source(a.p));
    t.room.leave(a.p);
    t.bots.shift();
    const heir = new Bot(t.room, 'Heir').join('attackers');
    expect(heir.p.idx).toBe(a.p.idx);
    t.bots.push(heir);
    t.wait(1.8); heir.put(1, 25);
    t.wait(0.5);
    expect(d.p.alive).toBe(false);
    expect(d.got('kill')[0]).toMatchObject({ killer: 255, assist: 255, w: 'frag' });
    expect([heir.p.kills + heir.p.assists, heir.p.sim.boost, heir.p.hp, mate.p.hp]).toEqual([0, 0, 100, 100]);
  });

  it('credit the thrower even after death', () => {
    const t = party(3, { mode: 'deathmatch' }), [a, b, c] = t.bots as [Bot, Bot, Bot];
    b.put(0, 24); b.p.hp = 20;
    t.room.powers.throwNade(a.p, { nade: 'frag', seq: 1, from: { x: 0, y: 0.1, z: 25, vx: 0, vy: 0, vz: 0, rest: true } });
    t.slay(a, c);
    t.wait(2.2);
    expect(b.got('kill').at(-1)).toMatchObject({ killer: a.p.idx, victim: b.p.idx });
    expect(a.p.kills).toBe(1);
  });
});

describe('streaks', () => {
  it('three kills fill the boost, dying before that breaks it, and a full one survives death', () => {
    for (const mode of ['deathmatch', 'hotspot'] as const) {
      const t = party(4, { mode }), [a, b] = t.bots as [Bot, Bot];
      const kill = (v: Bot, by: Bot): void => { t.until(() => v.p.alive); t.slay(v, by); };
      kill(b, a); kill(b, a);
      expect(a.p.sim.boost, mode).toBe(2);
      kill(a, b);
      expect(a.p.sim.boost).toBe(0);
      t.until(() => a.p.alive);
      for (let i = 0; i < 4; i++) kill(b, a);
      expect(a.p.sim.boost).toBe(STREAK_KILLS);
      kill(a, b);
      t.until(() => a.p.alive); t.wait(0.1);
      expect(a.snap!.self!.sim.boost).toBe(STREAK_KILLS);
    }
  });

  it('adds up over several rounds where there is one life in each', () => {
    const t = party(4, { mode: 'bomb', roundsToWin: 13 }), [a, b, , e] = t.bots as [Bot, Bot, Bot, Bot];
    t.slay(b, a); t.slay(a, e);
    expect(a.p.sim.boost).toBe(1);
    t.slay(e, null, 'fall');
    t.until(() => t.room.round === 2 && t.room.phase === Phase.Live);
    expect(a.p.sim.boost).toBe(1);
    t.slay(b, a); t.slay(e, a);
    expect(a.p.sim.boost).toBe(STREAK_KILLS);
  });

  it('never counts teammates, starts over with each match, and what dying takes away', () => {
    const t = party(4, { mode: 'hotspot' }, { matchEndSeconds: 0.2 }), [a, b, mate] = t.bots as [Bot, Bot, Bot];
    t.slay(mate, a);
    expect(a.p.sim.boost).toBe(0);
    a.p.sim.boost = STREAK_KILLS; a.p.sim.charges = 2; a.p.sim.power = 'dash'; a.p.sim.powerN = 3;
    t.slay(a, b);
    expect(a.p.sim).toMatchObject({ boost: STREAK_KILLS, charges: 0, power: null, powerN: 0 });
    t.room.scoreA = t.room.goal;
    t.until(() => t.room.phase === Phase.MatchEnd);
    t.until(() => t.room.phase === Phase.Live);
    expect(a.p.sim.boost).toBe(0);
  });

  it('the ability is the one picked in the menu, and does nothing without a full boost', () => {
    const t = party(2, { mode: 'deathmatch' }, {}, { ability: 'aegis' }), [a, b] = t.bots as [Bot, Bot];
    expect(a.p.sim.ability).toBe('aegis');
    a.p.sim.boost = STREAK_KILLS - 1;
    t.tap(a, Btn.Ability);
    expect(b.got('ability')).toHaveLength(0);
    t.ability(a);
    expect(b.got('ability')).toEqual([{ k: 'ability', p: a.p.idx, a: 'aegis' }]);
    // A change in the middle of a life waits for the next one.
    t.room.setLoadout(a.p, { primary: 'sniper', secondary: 'revolver', ability: 'phantom' });
    expect(a.p.sim).toMatchObject({ primary: 'rifle', secondary: 'pistol', ability: 'aegis' });
    t.slay(a, b); t.until(() => a.p.alive);
    expect(a.p.sim).toMatchObject({ primary: 'sniper', secondary: 'revolver', ability: 'phantom', mag: [5, 6] });
    // While spawn protection lasts it is immediate.
    t.room.setLoadout(a.p, { primary: 'lmg', secondary: 'revolver', ability: 'recon' });
    expect(a.p.sim).toMatchObject({ primary: 'lmg', secondary: 'revolver', ability: 'recon', slot: 0, mag: [80, 6] });
  });
});

describe('abilities', () => {
  it('Aegis takes the whole blow before armor and health, shows on the player, and fades', () => {
    const t = party(2, { mode: 'deathmatch' }, {}, { ability: 'aegis' }), [a, b] = t.bots as [Bot, Bot];
    a.put(0, 26.5); b.put(0, 23.5);
    t.ability(a);
    expect(a.snap!.self!.overshield).toBe(AEGIS.shield);
    expect(b.snap!.others[0]!.shielded).toBe(true);
    b.lookAt(a); b.buttons = Btn.Fire;
    t.until(() => a.got('hurt').length > 0, 2);
    b.buttons = 0;
    const took = a.got('hurt')[0]!.dmg;
    // A rifle round is 33 to an unarmored chest: the shield pays for all of it.
    expect(took).toBeGreaterThanOrEqual(24);
    expect(a.p).toMatchObject({ hp: 100, armor: 100, overshield: AEGIS.shield - took });
    expect(b.got('hit')[0]!.dmg).toBe(took);
    a.p.overshield = 50;
    t.room.hurt(a.p, b.p, { raw: 100, health: 80, armor: 10 }, 'body', 'rifle', 1, 0);
    expect(a.p).toMatchObject({ overshield: 0, hp: 60, armor: 95 });
    t.ability(a);
    t.wait(ABILITIES.aegis.seconds);
    expect(a.p.overshield).toBe(0);
    expect(b.snap!.others[0]!.shielded).toBe(false);
  });

  it('Recon shows every living enemy to the whole team and to nobody else', () => {
    const t = party(6, { mode: 'hotspot' }, {}, { ability: 'recon' }), [a, d1, mate, d2, , d3] = t.bots as [Bot, Bot, Bot, Bot, Bot, Bot];
    t.slay(d2, null, 'fall');
    t.ability(a);
    for (const b of [a, mate]) {
      expect(b.got('reveal')).toHaveLength(1);
      expect(b.got('reveal')[0]!.who.sort()).toEqual([d1.p.idx, d3.p.idx].sort());
      expect(b.got('reveal')[0]!.until).toBeGreaterThan(t.room.tick + (ABILITIES.recon.seconds - 0.5) * TICK_RATE);
    }
    for (const b of [d1, d2, d3]) expect(b.got('reveal')).toHaveLength(0);
    // Without teams it is for the user alone.
    const dm = party(3, { mode: 'deathmatch' }, {}, { ability: 'recon' });
    dm.ability(dm.bots[0]!);
    expect(dm.bots.map((b) => b.got('reveal').length)).toEqual([1, 0, 0]);
    expect(dm.bots[0]!.got('reveal')[0]!.who.sort()).toEqual([1, 2]);
  });

  it('an airstrike hits the roof and spares whoever is under it', () => {
    const t = party(5, { mode: 'hotspot' }, {}, { ability: 'airstrike' }), [a, inside, , onRoof, mate] = t.bots as [Bot, Bot, Bot, Bot, Bot];
    a.put(-9, -5, 7.3); a.aim(1, 7.3, -5);
    inside.put(1, -6); onRoof.put(1, -6, 7.3); mate.put(2, -6, 7.3);
    t.ability(a);
    const call = inside.got('ability')[0]!;
    expect(call).toMatchObject({ p: a.p.idx, a: 'airstrike' });
    expect(call.at![0]).toBeCloseTo(1, 0); expect(call.at![1]).toBeCloseTo(7.3, 1); expect(call.at![2]).toBeCloseTo(-5, 0);
    a.put(-34, 0);
    t.wait(AIRSTRIKE.delay - 0.5);
    expect(inside.got('blast')).toHaveLength(0);
    t.wait(0.5 + AIRSTRIKE.bombs * AIRSTRIKE.every);
    const hits = inside.got('blast');
    expect(hits).toHaveLength(AIRSTRIKE.bombs);
    // In a line along the direction of aim, evenly apart.
    for (let i = 1; i < hits.length; i++) expect(hits[i]!.at[0] - hits[i - 1]!.at[0]).toBeCloseTo(AIRSTRIKE.spacing, 1);
    expect(inside.p.hp).toBe(100);
    expect(mate.p.hp).toBe(100);
    expect(onRoof.p.alive).toBe(false);
    expect(onRoof.got('kill')[0]).toMatchObject({ killer: a.p.idx, w: 'airstrike' });
  });

  it('an airstrike called at the sky still lands inside the map', () => {
    const t = party(2, { mode: 'deathmatch' }, {}, { ability: 'airstrike' }), [a, b] = t.bots as [Bot, Bot];
    a.put(0, 27); a.pitch = 1.2; a.yaw = Math.PI / 2;
    t.ability(a);
    t.wait(3);
    expect(b.got('blast').length).toBeGreaterThan(1);
    for (const { at } of b.got('blast')) { expect(Math.abs(at[0])).toBeLessThan(38); expect(Math.abs(at[2])).toBeLessThan(32); }
  });

  it('Phantom hides the player from distant enemies, not from friends, until they attack', () => {
    const t = party(4, { mode: 'hotspot' }, {}, { ability: 'phantom' }), [a, foe, mate] = t.bots as [Bot, Bot, Bot];
    a.put(0, 27); foe.put(16, 27); mate.put(-16, 27);
    const seen = (b: Bot) => b.snap!.others.find((o) => o.idx === a.p.idx);
    t.wait(0.1);
    expect(seen(foe)).toBeTruthy();
    t.ability(a);
    expect(seen(foe)).toBeUndefined();
    expect(seen(mate)).toMatchObject({ cloaked: true });
    expect(a.snap!.self!.cloak).toBeGreaterThan(7 * TICK_RATE);
    // Only the user is told.
    expect(a.got('ability')).toHaveLength(1);
    expect([foe, mate].map((b) => b.got('ability').length)).toEqual([0, 0]);
    foe.put(9, 27); t.wait(0.1);
    expect(seen(foe)).toMatchObject({ cloaked: true });
    foe.put(16, 27);
    a.buttons = Btn.Fire; t.wait(0.1); a.buttons = 0; t.wait(0.1);
    expect(seen(foe)).toMatchObject({ cloaked: false });
    expect(a.snap!.self!.cloak).toBe(0);
    for (const end of [Btn.Nade, Btn.Slot3 | Btn.Fire]) {
      t.ability(a); expect(a.p.cloakUntil).toBeGreaterThan(t.room.tick);
      a.buttons = end; t.wait(0.8); a.buttons = 0;
      expect(a.p.cloakUntil, String(end)).toBe(0);
    }
    t.ability(a); t.wait(ABILITIES.phantom.seconds);
    expect(seen(foe)).toBeTruthy();
  });

  it('Blink and Overdrive reach everyone else as events', () => {
    const t = party(2, { mode: 'deathmatch' }, {}, { ability: 'blink' }), [a, b] = t.bots as [Bot, Bot];
    a.put(-14, 27); a.yaw = -Math.PI / 2;
    const x = a.p.sim.x;
    t.ability(a); t.tap(a, Btn.Ability); t.tap(a, Btn.Ability); t.tap(a, Btn.Ability);
    expect(b.got('ability')).toHaveLength(3);
    expect(a.p.sim.x - x).toBeGreaterThan(20);
  });
});

describe('crate powers', () => {
  it('Mend heals, and is not wasted on the healthy', () => {
    const t = party(2, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    t.power(a, 'mend');
    expect(a.p.sim).toMatchObject({ power: 'mend', powerN: 1 });
    expect(b.got('power')).toHaveLength(0);
    a.p.hp = 12; a.p.armor = 3;
    t.tap(a, Btn.Power);
    expect(a.p).toMatchObject({ hp: 100, armor: 100 });
    expect(a.p.sim).toMatchObject({ power: null, powerN: 0 });
    expect(b.got('power')).toEqual([{ k: 'power', p: a.p.idx, w: 'mend' }]);
  });

  it('Sonar shows enemies close by only', () => {
    const t = party(4, { mode: 'hotspot' }), [a, close, , distant] = t.bots as [Bot, Bot, Bot, Bot];
    a.put(0, 27); close.put(14, 27); distant.put(-34, -2);
    t.power(a, 'sonar');
    expect(a.got('reveal')[0]!.who).toEqual([close.p.idx]);
    expect(close.got('reveal')).toHaveLength(0);
  });

  it('Ember burns enemies and its owner inside the circle, and stops at walls', () => {
    const t = party(5, { mode: 'hotspot' }), [a, foe, mate, behind, out] = t.bots as [Bot, Bot, Bot, Bot, Bot];
    a.put(-12, 21); a.aim(-15.2, 0, 21);
    t.power(a, 'ember');
    const fire = foe.world.clouds[0]!;
    expect(fire).toMatchObject({ kind: 'fire', y: 0, r: EMBER.radius });
    expect(foe.got('power')[0]).toMatchObject({ w: 'ember', at: [fire.x, fire.y, fire.z] });
    foe.put(-15, 21); mate.put(-14, 21.5); behind.put(-18, 21); out.put(fire.x + EMBER.radius + 0.6, 21); a.put(-14.5, 20);
    t.wait(1);
    // Five hits of seven each second, straight to health.
    expect(foe.p.hp).toBeGreaterThanOrEqual(100 - 6 * EMBER.damage); expect(foe.p.hp).toBeLessThanOrEqual(100 - 4 * EMBER.damage);
    expect(foe.p.armor).toBe(100);
    expect(a.p.hp).toBeLessThan(80);
    expect(hp(mate, behind, out)).toEqual([100, 100, 100]);
    a.put(-34, 0);
    t.until(() => !foe.p.alive, 4);
    expect(foe.got('kill')[0]).toMatchObject({ killer: a.p.idx, w: 'fire' });
    t.wait(EMBER.seconds);
    expect(mate.world.clouds).toEqual([]);
  });

  it('Eclipse lands on the floor below the point of aim, within range', () => {
    const t = party(2, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    // At the wall of the dock, three metres up: the cloud forms at its foot, on this side.
    a.put(0, 25); a.aim(10, 3, 17);
    t.power(a, 'eclipse', 2);
    const c = b.world.clouds[0]!;
    expect(c).toMatchObject({ kind: 'eclipse', y: 0 });
    expect(c.x).toBeLessThan(10); expect(c.x).toBeGreaterThan(8.5);
    expect(a.p.sim).toMatchObject({ power: 'eclipse', powerN: 1 });
  });

  it('protection after spawning stops everything, and ends with the first attack', () => {
    const t = party(2, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    const protect = (): void => { a.p.shieldUntil = t.room.tick + 600; };
    a.put(0, 26); a.lookAt(b); protect();
    t.room.items.addCloud('fire', { x: 0, y: 0, z: 26 }, 3, 3, t.room.source(b.p));
    set(t, b, 'frag', 0, 25.5);
    set(t, b, 'flash', 0, 24, 1.5);
    expect(a.p.hp).toBe(100);
    expect(a.got('flashed')).toHaveLength(0);
    t.wait(1); a.put(0, 28);
    a.p.sim.power = 'sonar'; a.p.sim.powerN = 1; t.tap(a, Btn.Power);
    expect(a.p.shieldUntil).toBeGreaterThan(t.room.tick);
    for (const attack of [() => t.tap(a, Btn.Nade), () => t.power(a, 'ember'), () => { a.p.sim.ability = 'airstrike'; t.ability(a); }, () => { t.wait(0.6); t.tap(a, Btn.Fire); }]) {
      protect(); a.pitch = 0.5; attack();
      expect(a.p.shieldUntil).toBe(0);
    }
  });

  it('nothing happens without a power, whatever the client presses', () => {
    const t = party(2, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    for (let i = 0; i < 30; i++) { a.buttons = i % 2 ? Btn.Power | Btn.Ability : 0; t.wait(0.02); }
    expect([...b.got('power'), ...b.got('ability')]).toHaveLength(0);
  });
});

describe('match changes', () => {
  it('a new map or mode calls off everything on its way', () => {
    const t = party(2, { mode: 'deathmatch' }, quick), [a, b] = t.bots as [Bot, Bot];
    t.room.powers.throwNade(a.p, { nade: 'frag', seq: 1, from: { x: 0, y: 1, z: 26, vx: 0, vy: 0, vz: 0, rest: true } });
    t.room.items.addCloud('fire', { x: 0, y: 0, z: 26 }, 3, 60, t.room.source(a.p));
    a.p.sim.boost = STREAK_KILLS;
    t.room.configure({ ...t.room.options, mode: 'hotspot', map: 'desert' });
    expect(a.p).toMatchObject({ deployed: false, alive: false });
    t.room.deploy(a.p); t.room.deploy(b.p);
    b.events.length = 0;
    t.wait(3);
    expect(b.got('boom')).toHaveLength(0);
    expect(b.world).toEqual({ guns: [], crates: [], clouds: [], bodies: [] });
    expect(a.p.sim.boost).toBe(0);
    expect([a.p.team, b.p.team].sort()).toEqual(['attackers', 'defenders']);
  });
});
