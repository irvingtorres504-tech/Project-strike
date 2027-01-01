import { describe, expect, it } from 'vitest';
import { BombState, Btn, CRATE, NADE_MAX, Phase, POWER_ORDER, POWERS, TICK_RATE, WEAPONS, type GunId } from '@strike/shared';
import { Bot, party, type Party } from './bot.ts';

/** Leave a gun on the floor that nobody in particular dropped. */
function lay(t: Party, w: GunId, x: number, z: number, mag = 3, reserve = 7): void {
  t.room.items.guns.push({ id: t.room.nextId(), w, x, y: 0, z, yaw: 0, mag, reserve, from: new Bot(t.room, 'nobody').p, until: Infinity });
  t.room.items.changed = true;
}

describe('dropped guns', () => {
  it('the drop key throws down the gun in hand once per press, with its ammunition, and never the knife', () => {
    const t = party(2, { mode: 'deathmatch' }, {}, { primary: 'sniper' }), [a, b] = t.bots as [Bot, Bot];
    a.put(0, 27); a.p.sim.mag[0] = 2; a.p.sim.reserve[0] = 11;
    a.buttons = Btn.Drop; t.wait(0.5); a.buttons = 0; t.wait(0.05);
    expect(a.p.sim).toMatchObject({ primary: null, secondary: 'pistol', slot: 1 });
    expect(b.world.guns).toHaveLength(1);
    const g = b.world.guns[0]!;
    expect(g.w).toBe('sniper');
    // In front of the player, and clients are not told what is left in it or whose it was.
    expect(g.z).toBeCloseTo(27 - 1.85, 1); expect(g.y).toBe(0);
    expect(Object.keys(g).sort()).toEqual(['id', 'w', 'x', 'y', 'yaw', 'z']);
    t.tap(a, Btn.Drop);
    expect(a.p.sim).toMatchObject({ primary: null, secondary: null, slot: 2 });
    t.tap(a, Btn.Drop);
    expect(b.world.guns.map((o) => o.w)).toEqual(['sniper', 'pistol']);
    // Somebody whose slots are taken walks over them without effect; an empty slot fills itself.
    b.put(g.x, g.z); t.wait(0.3);
    expect(b.p.sim).toMatchObject({ primary: 'sniper', secondary: 'pistol' });
    Object.assign(b.p.sim, { primary: null, secondary: null, slot: 2 }); t.wait(0.2);
    expect(b.p.sim).toMatchObject({ primary: 'sniper', slot: 0, mag: [2, 13], reserve: [11, 52] });
    expect(a.got('gunTaken').map((e) => [e.p, e.w])).toEqual([[b.p.idx, 'sniper'], [b.p.idx, 'pistol']]);
    expect(b.world.guns).toEqual([]);
  });

  it('a gun left for somebody else never jumps back to whoever dropped it, except with Use', () => {
    const t = party(2, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    a.put(0, 27); t.tap(a, Btn.Drop);
    const { x, z } = b.world.guns[0]!;
    a.put(x, z); t.wait(3);
    expect(a.p.sim.primary).toBeNull();
    t.tap(a, Btn.Use);
    expect(a.p.sim.primary).toBe('rifle');
    t.wait(0.2); a.put(0, 27); t.tap(a, Btn.Drop);
    b.p.sim.primary = null; b.put(b.world.guns[0]!.x, b.world.guns[0]!.z); t.wait(0.1);
    expect(b.p.sim.primary).toBe('rifle');
  });

  it('a primary comes out when it beats what is in hand, a sidearm does not push it away', () => {
    const t = party(2, { mode: 'deathmatch' }), [a] = t.bots as [Bot, Bot];
    a.put(0, 27); t.tap(a, Btn.Slot2);
    a.p.sim.primary = null; lay(t, 'dmr', 0, 27); t.wait(0.1);
    expect(a.p.sim).toMatchObject({ primary: 'dmr', slot: 0 });
    a.p.sim.secondary = null; lay(t, 'revolver', 0, 27); t.wait(0.1);
    expect(a.p.sim).toMatchObject({ secondary: 'revolver', slot: 0 });
  });

  it('Use swaps for the gun on the floor, which leaves the old one in its place', () => {
    const t = party(2, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    a.put(0, 27); a.p.sim.mag[0] = 19; a.p.sim.reserve[0] = 40;
    lay(t, 'lmg', 1, 27, 44, 66);
    a.buttons = Btn.Use; t.wait(1); a.buttons = 0;
    expect(a.p.sim).toMatchObject({ primary: 'lmg', slot: 0, mag: [44, 13], reserve: [66, 52] });
    expect(b.world.guns).toEqual([expect.objectContaining({ w: 'rifle', x: 1, y: 0, z: 27 })]);
    t.wait(0.2); t.tap(a, Btn.Use);
    expect(a.p.sim).toMatchObject({ primary: 'rifle', mag: [19, 13], reserve: [40, 52] });
    // The same gun is no use, and nothing is within reach from further away.
    b.put(1, 27); b.p.sim.primary = 'lmg'; t.tap(b, Btn.Use);
    expect(b.world.guns).toHaveLength(1);
    b.p.sim.primary = 'smg'; b.put(3.2, 27); t.tap(b, Btn.Use);
    expect(b.p.sim.primary).toBe('smg');
    b.put(1, 27, 3); b.p.sim.grounded = false; b.buttons = Btn.Use; t.wait(0.04); b.buttons = 0;
    expect(b.p.sim.primary).toBe('smg');
  });

  it('dying drops the primary, or the sidearm without one, whatever the cause', () => {
    const t = party(3, { mode: 'deathmatch' }), [a, b, c] = t.bots as [Bot, Bot, Bot];
    a.put(0, 27); a.p.sim.mag[0] = 5;
    t.slay(a, null, 'fall'); t.wait(0.05);
    expect(c.world.guns.map((g) => g.w)).toEqual(['rifle']);
    b.put(6, 27); b.p.sim.primary = null;
    t.slay(b, c, 'frag'); t.wait(0.05);
    expect(c.world.guns.map((g) => g.w)).toEqual(['rifle', 'pistol']);
    c.p.sim.primary = null; c.put(c.world.guns[0]!.x, c.world.guns[0]!.z); t.wait(0.1);
    expect(c.p.sim.mag[0]).toBe(5);
    // Back at a spawn with a full kit, and nothing is dropped twice.
    t.until(() => a.p.alive && b.p.alive);
    expect(a.p.sim).toMatchObject({ primary: 'rifle', secondary: 'pistol', mag: [30, 13] });
  });

  it('a player who leaves or stays offline drops theirs too', () => {
    const t = party(3, { mode: 'deathmatch' }), [a, b, c] = t.bots as [Bot, Bot, Bot];
    a.put(0, 27); b.put(6, 27);
    t.room.leave(a.p); t.wait(0.05);
    expect(c.world.guns.map((g) => g.w)).toEqual(['rifle']);
    t.room.disconnect(b.p); t.wait(7.5);
    expect(c.world.guns).toHaveLength(1);
    t.wait(1);
    expect(b.p.alive).toBe(false);
    expect(c.world.guns).toHaveLength(2);
  });

  it('at most two dozen lie around, and they vanish after a while only where people respawn', () => {
    const t = party(2, { mode: 'deathmatch' }), [a] = t.bots as [Bot, Bot];
    a.put(0, 27);
    for (let i = 0; i < 30; i++) { a.p.sim.primary = i < 6 ? 'smg' : 'rifle'; a.p.sim.slot = 0; t.room.items.dropHeld(a.p); }
    expect(t.room.items.guns).toHaveLength(24);
    expect(t.room.items.guns.some((g) => g.w === 'smg')).toBe(false);
    a.put(-30, 29);
    t.wait(39); expect(a.world.guns).toHaveLength(24);
    t.wait(1.5); expect(a.world.guns).toHaveLength(0);
    const r = party(4, { mode: 'bomb' }), [x, y, z] = r.bots as [Bot, Bot, Bot, Bot];
    r.slay(y, x); r.wait(60);
    expect(z.world.guns).toHaveLength(1);
    r.slay(r.bots[3]!, x);
    r.until(() => r.room.round === 2);
    expect(z.world.guns).toHaveLength(0);
  });

  it('the charge goes before the gun, and planting before swapping', () => {
    const t = party(4, { mode: 'bomb' }, { plantSeconds: 0.5 }), carrier = t.bots.find((b) => b.p.idx === t.room.mode.bomb!.carrier)!;
    carrier.put(25, -14); lay(t, 'lmg', 25, -14);
    carrier.buttons = Btn.Use; t.until(() => t.room.phase === Phase.Planted, 2);
    expect(carrier.p.sim.primary).toBe('rifle');
    // Still holding the key once the charge is down does not count as another press.
    t.wait(0.5);
    expect(carrier.p.sim.primary).toBe('rifle');
    carrier.buttons = 0; t.wait(0.1);
    // A defender's press at the charge defuses and leaves the gun alone; two steps away it takes the gun.
    const d = t.bots.find((b) => b.p.team === 'defenders')!;
    d.put(26.9, -14); lay(t, 'dmr', 28.2, -14); t.tap(d, Btn.Use);
    expect(d.p.sim.primary).toBe('rifle');
    d.put(28.2, -14); t.tap(d, Btn.Use);
    expect(d.p.sim.primary).toBe('dmr');

    // A press in the air just before landing on the site is meant for the charge too.
    const j = party(4, { mode: 'bomb' }, { plantSeconds: 0.5 }), k = j.bots.find((b) => b.p.idx === j.room.mode.bomb!.carrier)!;
    k.put(25, -14, 0.8); k.p.sim.grounded = false; lay(j, 'lmg', 25, -14);
    k.buttons = Btn.Use; j.until(() => j.room.phase === Phase.Planted, 2);
    expect(k.p.sim.primary).toBe('rifle');

    const o = party(4, { mode: 'bomb' }), c = o.bots.find((b) => b.p.idx === o.room.mode.bomb!.carrier)!;
    o.tap(c, Btn.Drop);
    expect(o.room.mode.bomb!.state).toBe(BombState.Dropped);
    expect(c.p.sim.primary).toBe('rifle');
    o.tap(c, Btn.Drop);
    expect(c.p.sim.primary).toBeNull();
  });

  it('a key held through a gap in the connection is one press', () => {
    const t = party(2, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    a.put(0, 27); a.p.sim.nades = [3, 0, 0];
    a.buttons = Btn.Drop | Btn.Nade; t.wait(1);
    for (let i = 0; i < 40; i++) { b.send(); t.room.step(); }
    t.wait(1);
    expect(b.world.guns).toHaveLength(1);
    expect(b.got('nade')).toHaveLength(1);
    a.buttons = 0; t.wait(0.1);
    a.buttons = Btn.Drop | Btn.Nade; t.wait(1);
    expect(b.world.guns).toHaveLength(2);
    expect(b.got('nade')).toHaveLength(2);
  });

  it('hammering the keys cannot flood the room', () => {
    const t = party(2, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    a.put(0, 27);
    for (let i = 0; i < 20; i++) lay(t, i % 2 ? 'lmg' : 'sniper', 0, 27);
    b.events.length = 0;
    for (let i = 0; i < 120; i++) { a.buttons = i % 2 ? Btn.Use | Btn.Drop : 0; t.wait(1 / TICK_RATE); }
    expect(b.got('world').length).toBeLessThan(18);
  });
});

describe('supply crates', () => {
  const rules = { firstCrateSeconds: 1, crateSeconds: 2 };

  it('come on time while the match is live, to listed spots, and never more than two at once', () => {
    const t = party(2, { mode: 'deathmatch' }, { firstCrateSeconds: 3, crateSeconds: 2 }), [a] = t.bots as [Bot, Bot];
    expect(t.room.items.crates).toHaveLength(0);
    t.until(() => t.room.items.crates.length === 1, 1.5);
    t.wait(1.9); expect(t.room.items.crates).toHaveLength(1);
    t.wait(0.2); expect(t.room.items.crates).toHaveLength(2);
    t.wait(20); expect(t.room.items.crates).toHaveLength(CRATE.max);
    const { crates } = t.room.map.def, drops = a.got('crateDrop');
    expect(drops).toHaveLength(2);
    expect(new Set(drops.map((e) => e.at.join())).size).toBe(2);
    for (const { at } of drops) expect(crates.some((c) => c.x === at[0] && c.y === at[1] && c.z === at[2])).toBe(true);
    expect(a.world.crates.map((c) => c.land)).toEqual(t.room.items.crates.map((c) => c.land));
  });

  it('open only after touchdown, at arm\'s length, and give a power and a frag', () => {
    const t = party(2, { mode: 'deathmatch' }, rules), [a, b] = t.bots as [Bot, Bot];
    t.until(() => t.room.items.crates.length > 0);
    const c = t.room.items.crates[0]!;
    a.put(c.x, c.z);
    while (t.room.tick < c.land - 20) t.tap(a, Btn.Use);
    expect(t.room.items.crates).toContain(c);
    expect(a.p.sim.power).toBeNull();
    b.put(c.x + (c.x > 0 ? -3 : 3), c.z);
    t.wait(0.5);
    t.tap(b, Btn.Use);
    expect(b.p.sim.power).toBeNull();
    t.tap(a, Btn.Use);
    const { power, powerN } = a.p.sim;
    expect(POWER_ORDER).toContain(power);
    expect(powerN).toBe(POWERS[power!].uses);
    expect(a.p.sim.nades).toEqual([2, 1, 1]);
    expect(b.got('crateOpened')).toEqual([{ k: 'crateOpened', p: a.p.idx, power }]);
    expect(b.world.crates.some((o) => o.id === c.id)).toBe(false);
  });

  it('replace the power in hand and respect how many frags fit', () => {
    const t = party(2, { mode: 'deathmatch' }), [a] = t.bots as [Bot, Bot];
    a.put(0, 27);
    const seen = new Set<string>();
    for (let i = 0; i < 80; i++) {
      t.room.items.crates.push({ id: 1000 + i, x: 0, y: 0, z: 27, land: 0 });
      t.room.items.use(a.p);
      seen.add(a.p.sim.power!);
      expect(a.p.sim.powerN).toBe(POWERS[a.p.sim.power!].uses);
      expect(a.p.sim.nades[0]).toBeLessThanOrEqual(NADE_MAX);
    }
    expect(seen).toEqual(new Set(POWER_ORDER));
  });

  it('are not dropped in warm-up or between rounds, and are gone in the next one', () => {
    const t = party(2, { mode: 'bomb' }, { ...rules, liveSeconds: 4, endSeconds: 1 }), [a, d] = t.bots as [Bot, Bot];
    t.until(() => t.room.items.crates.length > 0);
    t.slay(d, a);
    t.until(() => t.room.phase === Phase.Freeze);
    expect(a.world.crates).toEqual([]);
    a.events.length = 0;
    t.until(() => t.room.phase === Phase.Live);
    t.wait(0.9); expect(a.got('crateDrop')).toHaveLength(0);
    t.wait(0.2); expect(a.got('crateDrop')).toHaveLength(1);
    t.room.leave(d.p); t.bots.pop();
    t.wait(0.1); expect(t.room.phase).toBe(Phase.Warmup);
    expect(a.world.crates).toEqual([]);
    a.events.length = 0; t.wait(5);
    expect(a.got('crateDrop')).toHaveLength(0);
  });
});

describe('telling clients about the world', () => {
  it('happens when something changes and not otherwise', () => {
    const t = party(2, { mode: 'deathmatch' }), [a, b] = t.bots as [Bot, Bot];
    a.put(0, 27);
    t.wait(2); expect(b.got('world')).toHaveLength(0);
    a.buttons = Btn.Drop; t.until(() => t.room.items.guns.length > 0); a.buttons = 0;
    expect(b.got('world')).toHaveLength(1);
    t.wait(1); expect(b.got('world')).toHaveLength(1);
  });

  it('includes whoever deploys late or reconnects', () => {
    const t = party(3, { mode: 'bomb' }), [a, b] = t.bots as [Bot, Bot, Bot];
    a.put(0, 27); t.tap(a, Btn.Drop); t.tap(a, Btn.Drop);
    const { guns } = t.room.items.view();
    expect(guns.length).toBeGreaterThan(0);
    const late = new Bot(t.room, 'Late');
    late.p = t.room.join('guest-late', 'Late', late.sink)!;
    t.bots.push(late); t.wait(0.2);
    // Nothing is sent to somebody who is still in the lobby.
    expect(late.events).toHaveLength(0);
    t.room.deploy(late.p); t.wait(0.05);
    expect(late.world.guns).toEqual(guns);
    t.room.disconnect(b.p); t.wait(1);
    b.events.length = 0; b.seq = 0;
    t.room.resume(b.p, b.sink); t.wait(0.05);
    expect(b.world.guns).toEqual(guns);
  });

  it('keeps guns full when the kit is changed before a round', () => {
    const t = party(2, { mode: 'bomb' }, { freezeSeconds: 2 }), [a, d] = t.bots as [Bot, Bot];
    t.slay(d, a);
    t.until(() => t.room.phase === Phase.Freeze);
    t.tap(a, Btn.Drop); t.tap(a, Btn.Drop);
    t.room.setLoadout(a.p, { primary: 'shotgun', secondary: 'autopistol', ability: 'recon' });
    expect(a.p.sim).toMatchObject({ primary: 'shotgun', secondary: 'autopistol', slot: 0, mag: [WEAPONS.shotgun.mag, WEAPONS.autopistol.mag] });
  });
});
