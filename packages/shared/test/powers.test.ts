import { describe, expect, it } from 'vitest';
import {
  ABILITY_ORDER, BLINK, Btn, CollisionWorld, computeDamage, createSim, decodeSnapshot, encodeSnapshot, giveNade, giveWeapon, heldWeapon, interactionAt, loseWeapon,
  NADE_MAX, Phase, phaseAllows, POWER_ORDER, PRIMARIES, SECONDARIES, SPRINT, stepPlayer, stepProjectile, STREAK_KILLS, THROW, WEAPON_ORDER, WEAPONS,
  type Cmd, type PlayerSim, type StepEvents, type StepFlags, type WorldItems,
} from '../src/index.ts';

const ground = { x0: -90, y0: -1, z0: -90, x1: 90, y1: 0, z1: 90 };
const free: StepFlags = { canMove: true, canShoot: true, busy: false };
const field = (): CollisionWorld => new CollisionWorld([ground]);

function run(w: CollisionWorld, s: PlayerSim, ticks: number, buttons: number, extra: Partial<Cmd> = {}, flags = free): StepEvents[] {
  const out: StepEvents[] = [];
  for (let i = 0; i < ticks; i++) out.push(stepPlayer(w, s, { seq: i + 1, buttons, yaw: 0, pitch: 0, viewTick: 0, ...extra }, flags, 0));
  return out;
}
const speed = (s: PlayerSim): number => Math.hypot(s.vx, s.vz);
const trip = (sim: PlayerSim): PlayerSim => decodeSnapshot(encodeSnapshot({
  tick: 1, ack: 1, phase: 3, timeLeft: 1, others: [], zone: null, bomb: { state: 0, carrier: 255, x: 0, y: 0, z: 0, timer: 0, progress: 0, actor: 255 },
  self: { alive: true, shielded: false, spawnId: 1, spawnYaw: 0, hp: 100, armor: 100, overshield: 0, cloak: 0, respawn: 0, sim },
})).self!.sim;

describe('sprint', () => {
  it('is faster than running, only forwards, and never while aiming, crouching or walking backwards', () => {
    const top = (buttons: number): number => { const s = createSim(); run(field(), s, 90, buttons); return speed(s); };
    const jog = top(Btn.Forward);
    expect(top(Btn.Forward | Btn.Sprint)).toBeCloseTo(jog * SPRINT.factor, 1);
    expect(top(Btn.Back | Btn.Sprint)).toBeCloseTo(jog, 1);
    expect(top(Btn.Left | Btn.Sprint)).toBeCloseTo(jog, 1);
    expect(top(Btn.Forward | Btn.Sprint | Btn.Ads)).toBeLessThan(jog);
    expect(top(Btn.Forward | Btn.Sprint | Btn.Crouch)).toBeLessThan(jog);
  });

  it('runs out, forces a rest, and comes back', () => {
    const s = createSim(), w = field();
    run(w, s, Math.ceil(SPRINT.drainSeconds * 60) + 5, Btn.Forward | Btn.Sprint);
    expect(s.winded).toBe(true);
    run(w, s, 30, Btn.Forward | Btn.Sprint);
    expect(speed(s)).toBeCloseTo(5.8 * 0.9, 1);
    run(w, s, Math.ceil(SPRINT.regenSeconds * SPRINT.recover * 60) + 30, Btn.Forward | Btn.Sprint);
    expect(speed(s)).toBeGreaterThan(5.8 * 0.9 * 1.2);
    run(w, s, 60 * 5, 0);
    expect(s.stamina).toBe(1);
  });

  it('does not shoot at full tilt, and a click held through the change still fires', () => {
    const s = createSim('dmr'), w = field();
    run(w, s, 60, Btn.Forward | Btn.Sprint);
    const at = run(w, s, 20, Btn.Forward | Btn.Sprint | Btn.Fire).findIndex((e) => e.shot);
    expect(at).toBeGreaterThan(2);
    expect(at).toBeLessThan(10);
  });

  it('is not possible while frozen', () => {
    const s = createSim();
    run(field(), s, 60, Btn.Forward | Btn.Sprint, {}, { canMove: false, canShoot: false, busy: false });
    expect(speed(s)).toBe(0);
    expect(s.stamina).toBe(1);
  });
});

describe('grenades', () => {
  it('are thrown once per press, after the wind-up, and block firing meanwhile', () => {
    const s = createSim(), w = field();
    const ev = run(w, s, 60, Btn.Nade | Btn.Fire);
    expect(ev.filter((e) => e.throwStarted)).toHaveLength(1);
    const at = ev.findIndex((e) => e.threw);
    expect(at / 60).toBeCloseTo(THROW.seconds - THROW.release, 1);
    expect(ev[at]!.threw).toMatchObject({ nade: 'frag', seq: at + 1 });
    expect(ev.slice(0, Math.floor(THROW.seconds * 60) - 1).some((e) => e.shot)).toBe(false);
    expect(ev.some((e) => e.shot)).toBe(true);
    expect(s.nades).toEqual([0, 1, 1]);
    expect(s.nade).toBe(1);
  });

  it('cycle through what is left and stop when there is nothing', () => {
    const s = createSim(), w = field(), press = (b: number): StepEvents[] => [...run(w, s, 1, b), ...run(w, s, 50, 0)];
    press(Btn.NadeNext); expect(s.nade).toBe(1);
    press(Btn.NadeNext); press(Btn.NadeNext); expect(s.nade).toBe(0);
    for (let i = 0; i < 3; i++) expect(press(Btn.Nade).some((e) => e.threw)).toBe(true);
    expect(s.nades).toEqual([0, 0, 0]);
    expect(press(Btn.Nade).some((e) => e.throwStarted)).toBe(false);
    expect(giveNade(s, 'smoke', 9)).toBe(true);
    expect(s.nades[2]).toBe(NADE_MAX);
    expect(giveNade(s, 'smoke')).toBe(false);
  });

  it('fly, bounce off walls, never pass through them, and come to rest on the floor', () => {
    const wall = { x0: -20, y0: 0, z0: -8.2, x1: 20, y1: 12, z1: -8 };
    const w = new CollisionWorld([ground, wall]), s = createSim();
    const from = run(w, s, 40, Btn.Nade, { pitch: 0.1 }).find((e) => e.threw)!.threw!.from;
    let bounces = 0;
    for (let i = 0; i < 600 && !from.rest; i++) {
      if (stepProjectile(w, from)) bounces++;
      expect(from.z).toBeGreaterThan(-8);
      expect(from.y).toBeGreaterThan(0);
    }
    expect(from.rest).toBe(true);
    expect(from.y).toBeCloseTo(THROW.radius, 1);
    expect(bounces).toBeGreaterThan(1);
  });

  it('carry a useful distance on open ground', () => {
    const w = field(), s = createSim();
    const p = run(w, s, 40, Btn.Nade, { pitch: 0.35 }).find((e) => e.threw)!.threw!.from;
    for (let i = 0; i < 600 && !p.rest; i++) stepProjectile(w, p);
    expect(-p.z).toBeGreaterThan(18);
    expect(-p.z).toBeLessThan(45);
  });
});

describe('streak abilities', () => {
  const charged = (id: (typeof ABILITY_ORDER)[number]): PlayerSim => { const s = createSim('rifle', 'pistol', id); s.boost = STREAK_KILLS; return s; };

  it('need a full boost, spend it, and trigger once per press', () => {
    for (const id of ABILITY_ORDER) {
      const s = charged(id), w = field();
      s.boost = STREAK_KILLS - 1;
      expect(run(w, s, 5, Btn.Ability).some((e) => e.ability)).toBe(false);
      run(w, s, 1, 0); s.boost = STREAK_KILLS;
      expect(run(w, s, 10, Btn.Ability).filter((e) => e.ability).map((e) => e.ability), id).toEqual([id]);
      expect(s.boost).toBe(0);
    }
  });

  it('do nothing while frozen or busy, and keep the boost', () => {
    for (const flags of [{ ...free, canShoot: false }, { ...free, busy: true }]) {
      const s = charged('overdrive');
      expect(run(field(), s, 5, Btn.Ability, {}, flags).some((e) => e.ability)).toBe(false);
      expect(s.boost).toBe(STREAK_KILLS);
    }
  });

  it('Overdrive makes the player faster and tireless for a while', () => {
    const s = charged('overdrive'), w = field();
    run(w, s, 1, Btn.Ability); run(w, s, 60, Btn.Forward);
    expect(speed(s)).toBeCloseTo(5.8 * 0.9 * 1.25, 1);
    run(w, s, 60 * 6, Btn.Forward | Btn.Sprint);
    expect(s.stamina).toBe(1);
    run(w, s, 60 * 3, Btn.Forward);
    expect(s.haste).toBe(0);
    expect(speed(s)).toBeCloseTo(5.8 * 0.9, 1);
  });

  it('Blink moves forward three times but never through a wall', () => {
    const s = charged('blink'), w = field();
    for (let i = 1; i <= 3; i++) { run(w, s, 1, Btn.Ability); run(w, s, 1, 0); expect(-s.z).toBeCloseTo(BLINK.distance * i, 0); }
    expect(run(w, s, 3, Btn.Ability).some((e) => e.ability)).toBe(false);
    const thin = new CollisionWorld([ground, { x0: -9, y0: 0, z0: -5.1, x1: 9, y1: 4, z1: -5 }]), b = charged('blink');
    run(thin, b, 1, Btn.Ability);
    expect(b.z).toBeCloseTo(-5 + 0.36, 1);
    run(thin, b, 30, 0);
    expect(b.y).toBeCloseTo(0, 3);
  });
});

describe('crate powers', () => {
  const holding = (id: (typeof POWER_ORDER)[number], n = 2): PlayerSim => { const s = createSim(); s.power = id; s.powerN = n; return s; };

  it('are used up one press at a time', () => {
    for (const id of POWER_ORDER) {
      const s = holding(id), w = field();
      expect(run(w, s, 30, Btn.Power).filter((e) => e.power), id).toHaveLength(1);
      run(w, s, 60, 0);
      expect(run(w, s, 30, Btn.Power).filter((e) => e.power), id).toHaveLength(1);
      expect([s.power, s.powerN]).toEqual([null, 0]);
      run(w, s, 60, 0);
      expect(run(w, s, 2, Btn.Power).some((e) => e.power)).toBe(false);
    }
  });

  it('Slipstream covers about five metres in the direction of travel and stops at walls', () => {
    const s = holding('dash'), w = field();
    run(w, s, 1, Btn.Power | Btn.Left); run(w, s, 30, 0);
    expect(-s.x).toBeGreaterThan(4); expect(-s.x).toBeLessThan(7);
    expect(Math.abs(s.z)).toBeLessThan(0.1);
    const near = holding('dash'), wall = new CollisionWorld([ground, { x0: -9, y0: 0, z0: -2.1, x1: 9, y1: 4, z1: -2 }]);
    run(wall, near, 30, Btn.Power);
    expect(near.z).toBeGreaterThan(-2 + 0.35);
  });

  it('Updraft reaches the next floor and lands softly', () => {
    const s = holding('updraft'), w = field();
    let top = 0;
    const ev = [...run(w, s, 1, Btn.Power)];
    for (let i = 0; i < 120; i++) { ev.push(...run(w, s, 1, 0)); top = Math.max(top, s.y); }
    expect(top).toBeGreaterThan(3.7); expect(top).toBeLessThan(4.6);
    expect(Math.max(...ev.map((e) => e.landed))).toBeLessThan(10);
    expect(s.soft).toBe(false);
  });
});

describe('prediction', () => {
  it('stays identical to the server through snapshots with every new action in play', () => {
    const boxes = [ground, { x0: -4, y0: 0, z0: -20, x1: 4, y1: 1.2, z1: -18 }, { x0: 6, y0: 0, z0: -30, x1: 7, y1: 5, z1: 10 }];
    for (const [k, ability] of ABILITY_ORDER.entries()) {
      const w = new CollisionWorld(boxes), server = createSim('smg', 'revolver', ability);
      let client = trip(server);
      for (let i = 0; i < 3000; i++) {
        const every = (n: number, len: number, b: number, off = 0): number => ((i + off) % n < len ? b : 0);
        const buttons = every(400, 330, Btn.Forward) | every(170, 120, Btn.Sprint) | every(230, 4, Btn.Nade, 7) | every(310, 2, Btn.NadeNext) | every(290, 3, Btn.Ability) | every(260, 3, Btn.Power, 90)
          | every(140, 35, Btn.Fire, 60) | every(500, 3, Btn.Slot2) | every(500, 3, Btn.Slot1, 250) | every(97, 2, Btn.Jump) | every(350, 40, Btn.Crouch);
        const cmd = { seq: i, yaw: Math.fround(Math.sin(i / 200 + k) * 3), pitch: 0 };
        if (i % 150 === 0) { server.boost = STREAK_KILLS; server.power = POWER_ORDER[(i / 150) % 6]!; server.powerN = 2; giveNade(server, 'frag'); giveNade(server, 'smoke'); server.reserve[0] = 90; }
        if (i % 3 === 0) client = trip(server);
        const a = run(w, server, 1, buttons, cmd)[0]!, b = run(w, client, 1, buttons, cmd)[0]!;
        const what = (e: StepEvents): unknown[] => [i, !!e.shot, e.reloadStarted, e.throwStarted, e.threw?.nade, e.ability, e.power, e.jumped];
        expect(what(b), `${ability} at tick ${i}`).toEqual(what(a));
        expect(Math.hypot(server.x - client.x, server.y - client.y, server.z - client.z), `${ability} position at tick ${i}`).toBeLessThan(0.002);
        if (Math.hypot(server.x, server.z) > 60) { Object.assign(server, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }); client = trip(server); }
      }
    }
  });
});

describe('guns on the floor', () => {
  it('leave the hand with their ammunition and bring out the next one', () => {
    const s = createSim('lmg', 'revolver');
    s.mag[0] = 41;
    expect(loseWeapon(s, 0)).toEqual({ w: 'lmg', mag: 41, reserve: WEAPONS.lmg.reserve });
    expect([s.primary, heldWeapon(s), s.draw > 0]).toEqual([null, 'revolver', true]);
    expect(loseWeapon(s, 0)).toBeNull();
    expect(loseWeapon(s, 1)?.w).toBe('revolver');
    expect(heldWeapon(s)).toBe('knife');
    // The keys of empty slots do nothing, and nothing crashes with bare hands.
    run(field(), s, 40, Btn.Slot1 | Btn.Fire); run(field(), s, 40, Btn.Slot2 | Btn.Reload);
    expect(heldWeapon(s)).toBe('knife');
    expect(trip(s)).toMatchObject({ primary: null, secondary: null, slot: 2 });
    giveWeapon(s, 'sniper', 2, 9, true);
    expect([s.primary, s.slot, s.mag[0], s.reserve[0]]).toEqual(['sniper', 0, 2, 9]);
    giveWeapon(s, 'pistol', 5, 5, false);
    expect([s.secondary, s.slot]).toEqual(['pistol', 0]);
  });

  it('are offered for a swap only when they are of use', () => {
    const s = createSim('rifle', 'pistol'), items: WorldItems = { guns: [], crates: [], clouds: [], bodies: [] }, open = field();
    const gun = (id: number, w: (typeof PRIMARIES)[number] | (typeof SECONDARIES)[number], x: number): void => { items.guns.push({ id, w, x, y: 0, z: 0, yaw: 0 }); };
    gun(1, 'rifle', 0.2);
    expect(interactionAt(open, s, items, 100)).toBeNull();
    gun(2, 'sniper', 1.2); gun(3, 'revolver', 0.9);
    expect(interactionAt(open, s, items, 100)).toEqual({ kind: 'gun', id: 3 });
    items.bodies.push({ id: 4, victim: 1, x: 1, y: 0, z: 0, yaw: 0, found: false });
    expect(interactionAt(open, s, items, 100)).toEqual({ kind: 'body', id: 4 });
    items.crates.push({ id: 5, x: 1, y: 0, z: 0, land: 200 });
    expect(interactionAt(open, s, items, 100)).toEqual({ kind: 'body', id: 4 });
    expect(interactionAt(open, s, items, 200)).toEqual({ kind: 'crate', id: 5 });
    s.y = 3.4;
    expect(interactionAt(open, s, items, 200)).toBeNull();
  });

  it('of the same kind are offered once ours has run dry, and never through a wall', () => {
    const s = createSim('rifle'), items: WorldItems = { guns: [{ id: 1, w: 'rifle', x: 1, y: 0, z: 0, yaw: 0 }], crates: [], clouds: [], bodies: [] };
    expect(interactionAt(field(), s, items, 1)).toBeNull();
    s.mag[0] = 0; expect(interactionAt(field(), s, items, 1)).toBeNull();
    s.reserve[0] = 0; expect(interactionAt(field(), s, items, 1)).toEqual({ kind: 'gun', id: 1 });
    const wall = (h: number): CollisionWorld => new CollisionWorld([ground, { x0: 0.5, y0: 0, z0: -3, x1: 0.7, y1: h, z1: 3 }]);
    expect(interactionAt(wall(3), s, items, 1)).toBeNull();
    // Reaching over something low is fine.
    expect(interactionAt(wall(0.5), s, items, 1)).toEqual({ kind: 'gun', id: 1 });
  });
});

describe('arsenal', () => {
  it('fits the wire format and puts every gun in the right slot', () => {
    expect(WEAPON_ORDER.length).toBeLessThanOrEqual(16);
    expect(new Set(WEAPON_ORDER)).toEqual(new Set(Object.keys(WEAPONS)));
    for (const id of PRIMARIES) expect(WEAPONS[id].slot).toBe(0);
    for (const id of SECONDARIES) expect(WEAPONS[id].slot).toBe(1);
    for (const def of Object.values(WEAPONS)) { expect(def.mag).toBeLessThan(256); expect(def.reserve).toBeLessThan(256); }
  });

  it('keeps the promises made in the descriptions', () => {
    const at = (id: 'dmr' | 'revolver' | 'carbine', zone: 'head' | 'body', d: number): number => computeDamage(WEAPONS[id], WEAPONS[id].damage, zone, d, 100).health;
    expect(at('dmr', 'body', 30) * 2).toBeGreaterThanOrEqual(100);
    expect(at('dmr', 'head', 80)).toBeGreaterThanOrEqual(100);
    expect(at('revolver', 'head', 25)).toBeGreaterThanOrEqual(100);
    expect(WEAPONS.carbine.silent).toBe(true);
  });
});

describe('phases', () => {
  it('lets players spread out before an Impostor round, but not hurt anyone', () => {
    expect(phaseAllows(Phase.Freeze, 'impostor')).toEqual({ canMove: true, canShoot: false });
    expect(phaseAllows(Phase.Freeze, 'bomb')).toEqual({ canMove: false, canShoot: false });
    expect(phaseAllows(Phase.MatchEnd, 'impostor')).toEqual({ canMove: false, canShoot: false });
  });
});
