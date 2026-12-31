import { describe, expect, it } from 'vitest';
import {
  Btn, CollisionWorld, computeDamage, createSim, cleanName, decodeCmds, decodeSnapshot, encodeCmds, encodeSnapshot,
  headCenter, pelletDirs, PRIMARIES, rayPlayer, stepPlayer, WEAPONS, type Cmd, type PlayerSim, type Snapshot, type StepEvents,
} from '../src/index.ts';

const ground = { x0: -50, y0: -1, z0: -50, x1: 50, y1: 0, z1: 50 };
const free = { canMove: true, canShoot: true, busy: false };

function run(w: CollisionWorld, s: PlayerSim, ticks: number, buttons: number, extra: Partial<Cmd> = {}): StepEvents[] {
  const out: StepEvents[] = [];
  for (let i = 0; i < ticks; i++) out.push(stepPlayer(w, s, { seq: i + 1, buttons, yaw: 0, pitch: 0, viewTick: 0, ...extra }, free, 0));
  return out;
}

describe('movement', () => {
  it('runs at the weapon-adjusted top speed and stops quickly', () => {
    const s = createSim('rifle'), w = new CollisionWorld([ground]);
    run(w, s, 60, Btn.Forward);
    expect(-s.vz).toBeCloseTo(5.8 * 0.9, 1);
    run(w, s, 30, 0);
    expect(Math.hypot(s.vx, s.vz)).toBeLessThan(0.05);
  });

  it('stops at walls without entering them', () => {
    const w = new CollisionWorld([ground, { x0: -5, y0: 0, z0: -4, x1: 5, y1: 3, z1: -3 }]);
    const s = createSim();
    run(w, s, 120, Btn.Forward);
    expect(s.z).toBeCloseTo(-3 + 0.36, 3);
  });

  it('climbs stairs but not a waist-high ledge', () => {
    const steps = Array.from({ length: 5 }, (_, i) => ({ x0: -2, y0: 0, z0: -3 - i * 0.7, x1: 2, y1: 0.4 * (i + 1), z1: -2.3 - i * 0.7 }));
    const top = { x0: -2, y0: 0, z0: -12, x1: 2, y1: 2, z1: -5.8 };
    const s = createSim();
    run(new CollisionWorld([ground, ...steps, top]), s, 120, Btn.Forward);
    expect(s.y).toBeCloseTo(2, 2);
    const s2 = createSim();
    run(new CollisionWorld([ground, { x0: -5, y0: 0, z0: -4, x1: 5, y1: 0.9, z1: -3 }]), s2, 120, Btn.Forward);
    expect(s2.y).toBeCloseTo(0, 3);
  });

  it('jumps onto a 1.2 m crate but not a 1.4 m one, and does not auto-repeat', () => {
    const jumpOnto = (h: number) => {
      const w = new CollisionWorld([ground, { x0: -5, y0: 0, z0: -9, x1: 5, y1: h, z1: -0.4 }]);
      const s = createSim();
      const ev = run(w, s, 90, Btn.Forward | Btn.Jump);
      return { y: s.y, jumps: ev.filter((e) => e.jumped).length };
    };
    expect(jumpOnto(1.2).y).toBeCloseTo(1.2, 2);
    expect(jumpOnto(1.4).y).toBeCloseTo(0, 2);
    expect(jumpOnto(1.2).jumps).toBe(1);
  });

  it('cannot stand up under a low ceiling', () => {
    const w = new CollisionWorld([ground, { x0: -5, y0: 1.4, z0: -9, x1: 5, y1: 3, z1: -1.5 }]);
    const s = createSim();
    run(w, s, 30, Btn.Crouch);
    run(w, s, 200, Btn.Crouch | Btn.Forward);
    expect(s.z).toBeLessThan(-2);
    run(w, s, 30, 0);
    expect(s.crouch).toBeGreaterThan(0.6);
  });
});

describe('weapons', () => {
  it.each(PRIMARIES)('%s fires at its rated speed and empties its magazine', (id) => {
    const w = new CollisionWorld([ground]), s = createSim(id), def = WEAPONS[id];
    // Alternate the trigger every tick so semi-automatic weapons keep firing.
    const at: number[] = [];
    for (let i = 0; at.length < def.mag && i < 2000; i++) {
      const buttons = def.auto || i % 2 === 0 ? Btn.Fire : 0;
      if (stepPlayer(w, s, { seq: i + 1, buttons, yaw: 0, pitch: 0, viewTick: 0 }, free, 0).shot) at.push(i);
    }
    expect(at).toHaveLength(def.mag);
    const rate = (at.length - 1) / ((at[at.length - 1]! - at[0]!) / 60) * 60;
    expect(rate).toBeGreaterThan(def.rpm * 0.93);
    expect(rate).toBeLessThan(def.rpm * 1.02);
    expect(s.mag[0]).toBe(0);
  });

  it('reloads after exactly the listed time, and shell by shell for the shotgun', () => {
    const w = new CollisionWorld([ground]);
    const s = createSim('rifle');
    s.mag[0] = 3;
    run(w, s, Math.floor(WEAPONS.rifle.reloadTime * 60) - 2, Btn.Reload);
    expect(s.mag[0]).toBe(3);
    run(w, s, 5, 0);
    expect(s.mag).toEqual([30, 13]);
    expect(s.reserve[0]).toBe(63);
    const g = createSim('shotgun');
    g.mag[0] = 2;
    run(w, g, 100, Btn.Reload);
    expect(g.mag[0]).toBeGreaterThan(2);
    expect(g.mag[0]).toBeLessThan(7);
    expect(run(w, g, 2, Btn.Fire).some((e) => e.shot)).toBe(true);
  });

  it('fires semi-automatic weapons once per click', () => {
    const w = new CollisionWorld([ground]), s = createSim();
    run(w, s, 40, Btn.Slot2);
    expect(run(w, s, 60, Btn.Fire).filter((e) => e.shot)).toHaveLength(1);
  });

  it.each([['sniper', Btn.Slot1, Btn.Slot2, Btn.Fire], ['shotgun', Btn.Slot1, Btn.Slot2, Btn.Fire], ['rifle', Btn.Slot3, Btn.Slot2, Btn.Ads]] as const)(
    '%s loadout: tapping another slot and back does not beat the fire rate', (id, own, other, trigger) => {
      const between = (swap: boolean): number => {
        const w = new CollisionWorld([ground]), s = createSim(id);
        run(w, s, 60, own);
        const at: number[] = [];
        for (let i = 0; at.length < 2 && i < 400; i++) {
          const since = at.length ? i - at[0]! : -1;
          const b = swap && since === 1 ? other : swap && since === 2 ? own : i % 2 ? trigger : 0; // Released every other tick, for weapons that fire once per click.
          if (run(w, s, 1, b)[0]!.shot) at.push(i);
        }
        return at[1]! - at[0]!;
      };
      expect(between(true)).toBeGreaterThanOrEqual(between(false) - 2);
    });

  it('fires on the same tick after every trip through a snapshot', () => {
    const w = new CollisionWorld([ground]);
    const trip = (sim: PlayerSim): PlayerSim => decodeSnapshot(encodeSnapshot({
      tick: 1, ack: 1, phase: 3, timeLeft: 1, others: [], bomb: { state: 0, carrier: 255, x: 0, y: 0, z: 0, timer: 0, progress: 0, actor: 255 }, zone: null,
      self: { alive: true, shielded: false, spawnId: 1, spawnYaw: 0, hp: 100, armor: 100, overshield: 0, cloak: 0, respawn: 0, sim },
    })).self!.sim;
    for (const id of ['rifle', 'smg', 'sniper', 'shotgun'] as const) {
      const server = createSim(id);
      let client = createSim(id);
      for (let i = 0; i < 2400; i++) {
        // Mostly trigger, with reloads and weapon switches thrown in.
        const buttons = (i % 97 < 80 && (i >> 1) % 3 ? Btn.Fire : 0) | (i % 211 === 0 ? Btn.Reload : 0) | (i % 307 === 0 ? Btn.Slot2 : i % 307 === 40 ? Btn.Slot1 : 0);
        if (i % 3 === 0) client = trip(server);
        const a = run(w, server, 1, buttons, { seq: i })[0]!, b = run(w, client, 1, buttons, { seq: i })[0]!;
        expect([i, !!b.shot, b.reloadStarted], `${id} at tick ${i}`).toEqual([i, !!a.shot, a.reloadStarted]);
        if (server.reserve[0] < 5) { server.reserve[0] = 60; client.reserve[0] = 60; }
      }
    }
  });

  it('climbs under sustained fire and settles afterwards', () => {
    const w = new CollisionWorld([ground]), s = createSim('rifle');
    run(w, s, 60, Btn.Fire);
    expect(s.punchPitch).toBeGreaterThan(0.02);
    run(w, s, 60, 0);
    expect(Math.abs(s.punchPitch)).toBeLessThan(0.001);
  });

  it('derives the same pellets from the same seed', () => {
    expect(pelletDirs(1, 0.2, 0.05, 99, 9)).toEqual(pelletDirs(1, 0.2, 0.05, 99, 9));
    expect(pelletDirs(1, 0.2, 0.05, 99, 9)).not.toEqual(pelletDirs(1, 0.2, 0.05, 100, 9));
  });

  it('kills with one rifle headshot through armor, not with one body shot', () => {
    // At any distance the maps allow.
    expect(computeDamage(WEAPONS.rifle, WEAPONS.rifle.damage, 'head', 80, 100).health).toBeGreaterThanOrEqual(100);
    expect(computeDamage(WEAPONS.rifle, 33, 'body', 10, 100).health).toBeLessThan(35);
    expect(computeDamage(WEAPONS.sniper, 118, 'body', 40, 100).health).toBeGreaterThanOrEqual(100);
  });
});

describe('hitboxes', () => {
  const pose = { x: 0, y: 0, z: -10, yaw: 0, crouch: 0 };
  const d = { x: 0, y: 0, z: -1 };
  it('separates head, body and legs', () => {
    const c = headCenter(pose);
    expect(rayPlayer({ x: c.x, y: c.y, z: 0 }, d, 100, pose)?.zone).toBe('head');
    expect(rayPlayer({ x: 0, y: 1.2, z: 0 }, d, 100, pose)?.zone).toBe('body');
    expect(rayPlayer({ x: 0, y: 0.4, z: 0 }, d, 100, pose)?.zone).toBe('legs');
    expect(rayPlayer({ x: 0.6, y: 1.2, z: 0 }, d, 100, pose)).toBeNull();
    expect(rayPlayer({ x: 0, y: 1.2, z: 0 }, { x: 0, y: 0, z: 1 }, 100, pose)).toBeNull();
  });
  it('lowers with crouching', () => {
    // The drawn head of a crouched player spans about 1.06 to 1.33 m.
    for (const y of [1.08, 1.2, 1.32]) expect(rayPlayer({ x: 0, y, z: 0 }, d, 100, { ...pose, crouch: 1 })?.zone, `at ${y}`).toBe('head');
    expect(rayPlayer({ x: 0, y: 1.64, z: 0 }, d, 100, { ...pose, crouch: 1 })).toBeNull();
  });
});

describe('protocol', () => {
  it('round-trips commands and rejects malformed packets', () => {
    const cmds: Cmd[] = [1, 2, 3].map((i) => ({ seq: 40 + i, buttons: i * 300_000, yaw: i / 4, pitch: -i / 8, viewTick: 1000.5 }));
    expect(decodeCmds(encodeCmds(cmds))).toEqual(cmds);
    expect(decodeCmds(new ArrayBuffer(0))).toBeNull();
    expect(decodeCmds(new ArrayBuffer(6))).toBeNull();
    expect(decodeCmds(encodeCmds([{ ...cmds[0]!, yaw: NaN }]))).toBeNull();
    expect(decodeCmds(encodeCmds(cmds).slice(0, -1))).toBeNull();
  });

  it('round-trips a full snapshot in few bytes', () => {
    const sim = createSim('smg');
    Object.assign(sim, { x: 1.5, y: 0.25, z: -3.5, vx: 0.5, crouch: 0.5, ads: 1, slot: 1 });
    const snap: Snapshot = {
      tick: 123456, ack: 789, phase: 4, timeLeft: 2400,
      self: { alive: true, shielded: false, spawnId: 7, spawnYaw: 0.5, hp: 88, armor: 40, overshield: 60, cloak: 200, respawn: 0, sim },
      bomb: { state: 3, carrier: 255, x: 10, y: 0, z: -4, timer: 1200, progress: 0.2, actor: 4 },
      zone: { index: 2, holder: 'contested', moves: 900 },
      others: Array.from({ length: 9 }, (_, i) => ({
        idx: i, alive: true, grounded: true, ads: false, reloading: false, using: false, shielded: false, sprinting: i % 2 === 0, cloaked: i === 3,
        x: i, y: 0, z: -i, yaw: 0.25 * i, pitch: -0.1, crouch: 1, weapon: 10, hp: 255,
      })),
    };
    const bytes = encodeSnapshot(snap);
    expect(bytes.byteLength).toBeLessThan(260);
    const back = decodeSnapshot(bytes);
    expect(back.self).toEqual(snap.self);
    expect(back.others[4]!.yaw).toBeCloseTo(1, 3);
    expect(back.others[4]!.x).toBeCloseTo(4, 2);
    expect(back.others[4]).toMatchObject({ weapon: 10, crouch: 1, sprinting: true, cloaked: false });
    expect(back.others[3]).toMatchObject({ sprinting: false, cloaked: true });
    expect(back.zone).toEqual(snap.zone);
    expect(back.bomb.progress).toBeCloseTo(0.2, 2);
  });

  it('cleans hostile names', () => {
    expect(cleanName('  <b>Ana\u202e\u0000  </b> ')).toBe('bAna /b');
    expect(cleanName('')).toBe('Operator');
    expect(cleanName('x'.repeat(50))).toHaveLength(16);
  });
});
