import { Group, Quaternion, Vector3, type Object3D } from 'three';
import { clamp, wrapAngle, type Team, type WeaponId } from '@strike/shared';
import type { Corpse, RemoteView } from '../game/game.ts';
import { Kit } from './kit.ts';
import { createWeapon, type WeaponModel } from './weapons.ts';

/** Two original factions: the ochre-clad Outriders attack, the slate-blue Wardens defend. */
interface Look { cloth: string; cloth2: string; vest: string; gear: string; helmet: string; accent: string; skin: string }
const LOOKS: Record<Team, Look> = {
  attackers: { cloth: '#7c5f3a', cloth2: '#5a4730', vest: '#3d3528', gear: '#2c2720', helmet: '#6b5434', accent: '#e9b44c', skin: '#b98a63' },
  defenders: { cloth: '#44586a', cloth2: '#33414e', vest: '#232c35', gear: '#1a2027', helmet: '#3a4c5c', accent: '#62b1d8', skin: '#c59a78' },
  none: { cloth: '#5d6152', cloth2: '#45483d', vest: '#2e302b', gear: '#212320', helmet: '#53574a', accent: '#d8d4c4', skin: '#b98a63' },
};

const UP = new Vector3(0, 1, 0), DOWN = new Vector3(0, -1, 0);
const a = new Vector3(), b = new Vector3(), c = new Vector3(), d = new Vector3(), q = new Quaternion();

/** Point a limb segment (modelled along -Y) from one joint to the next. */
function aim(o: Object3D, from: Vector3, to: Vector3): void {
  o.position.copy(from);
  d.copy(to).sub(from).normalize();
  o.quaternion.copy(q.setFromUnitVectors(DOWN, d));
}

/** Two-bone IK: place elbow or knee between root and target, bending towards `pole`. */
function limb(upper: Object3D, lower: Object3D, root: Vector3, target: Vector3, l1: number, l2: number, pole: Vector3): void {
  a.copy(target).sub(root);
  const len = clamp(a.length(), 0.08, l1 + l2 - 0.004);
  a.normalize();
  const cos = clamp((l1 * l1 + len * len - l2 * l2) / (2 * l1 * len), -1, 1), sin = Math.sqrt(1 - cos * cos);
  b.copy(pole).addScaledVector(a, -pole.dot(a)).normalize();
  c.copy(root).addScaledVector(a, l1 * cos).addScaledVector(b, l1 * sin);
  const end = b.copy(root).addScaledVector(a, len);
  aim(upper, root, c);
  aim(lower, c, end);
}

const THIGH = 0.44, SHIN = 0.46, UPPER = 0.3, FORE = 0.29;

interface Outfit { torso: Object3D; head: Object3D; arms: [Object3D, Object3D][]; legs: [Object3D, Object3D, Object3D][] }
const OUTFITS = new Map<Team, Outfit>();

/** Models one team's clothing once. Characters wear copies that share the geometry. */
function tailor(team: Team): Outfit {
  const l = LOOKS[team];
  // Torso, built upward from the hips.
  const t = new Kit()
    .box('cloth', l.cloth2, 0, 0.03, 0, 0.34, 0.2, 0.22).box('cloth', l.gear, 0, 0.12, 0, 0.36, 0.06, 0.24)
    .box('cloth', l.cloth, 0, 0.28, 0, 0.36, 0.3, 0.22).box('cloth', l.cloth, 0, 0.45, 0.005, 0.42, 0.16, 0.22)
    // Plate carrier, pouches and shoulder straps.
    .box('poly', l.vest, 0, 0.33, -0.09, 0.32, 0.32, 0.1).box('poly', l.vest, 0, 0.33, 0.1, 0.32, 0.34, 0.09)
    .box('poly', l.vest, -0.13, 0.5, 0, 0.07, 0.05, 0.23).box('poly', l.vest, 0.13, 0.5, 0, 0.07, 0.05, 0.23)
    .box('poly', l.gear, -0.1, 0.23, -0.155, 0.075, 0.13, 0.05).box('poly', l.gear, 0, 0.23, -0.155, 0.075, 0.13, 0.05).box('poly', l.gear, 0.1, 0.23, -0.155, 0.075, 0.13, 0.05)
    .box('poly', l.gear, -0.2, 0.12, 0, 0.05, 0.13, 0.12).box('poly', l.accent, 0.09, 0.42, -0.142, 0.08, 0.035, 0.008)
    .tube('cloth', l.cloth2, 0, 0.55, 0, 0.065, 0.08, 'y');
  if (team === 'attackers') t.box('cloth', l.cloth2, 0, 0.33, 0.2, 0.28, 0.36, 0.13).tube('cloth', '#8b7a55', 0, 0.54, 0.2, 0.06, 0.32, 'x').ball('cloth', '#9b5a34', 0, 0.53, -0.02, 0.12, 1, 0.5, 0.95);
  else t.box('poly', l.gear, 0, 0.36, 0.17, 0.2, 0.22, 0.07).tube('metal', '#15191d', 0.09, 0.62, 0.17, 0.005, 0.34, 'y').box('poly', l.vest, -0.235, 0.46, 0, 0.09, 0.13, 0.16).box('poly', l.vest, 0.235, 0.46, 0, 0.09, 0.13, 0.16);

  const h = new Kit().ball('cloth', l.skin, 0, 0.11, 0, 0.1, 0.92, 1.12, 1);
  if (team === 'attackers') {
    // Wrapped scarf, goggles and a soft cap.
    h.ball('cloth', '#8a6a42', 0, 0.075, -0.012, 0.108, 0.98, 0.72, 1.02).box('poly', '#1b1a17', 0, 0.135, -0.088, 0.165, 0.052, 0.04).box('metal', '#c98b2e', 0, 0.136, -0.108, 0.14, 0.034, 0.01)
      .ball('cloth', l.helmet, 0, 0.165, 0.008, 0.118, 1, 0.72, 1.06).box('cloth', l.helmet, 0, 0.17, -0.12, 0.15, 0.014, 0.09, 0.18);
  } else {
    // Hard helmet with a full visor and side comms.
    h.ball('poly', l.helmet, 0, 0.145, 0.012, 0.132, 1, 0.94, 1.08).box('poly', l.helmet, 0, 0.055, 0.065, 0.2, 0.09, 0.12)
      .box('metal', '#0e1a22', 0, 0.108, -0.092, 0.172, 0.085, 0.05).box('metal', l.accent, 0, 0.158, -0.121, 0.13, 0.007, 0.006)
      .box('poly', l.gear, 0, 0.03, -0.08, 0.11, 0.06, 0.06).box('poly', l.gear, -0.128, 0.1, 0.01, 0.03, 0.08, 0.07).box('poly', l.gear, 0.128, 0.1, 0.01, 0.03, 0.08, 0.07);
  }
  const arms: Outfit['arms'] = [], legs: Outfit['legs'] = [];

  for (const side of [1, -1]) {
    const up = new Kit().capsule('cloth', l.cloth, 0, -UPPER / 2, 0, 0.062, UPPER - 0.08).ball('cloth', l.cloth, 0, 0, 0, 0.078);
    if (side < 0) up.box('poly', l.accent, 0, -0.12, 0, 0.135, 0.04, 0.135);
    const lo = new Kit().capsule('cloth', l.cloth, 0, -FORE * 0.42, 0, 0.05, FORE * 0.55).box('poly', l.gear, 0, -0.01, 0.03, 0.09, 0.09, 0.06)
      .ball('poly', l.gear, 0, -FORE - 0.02, 0, 0.05, 0.9, 1.25, 0.9);
    arms.push([up.build(true), lo.build(true)]);

    const th = new Kit().capsule('cloth', l.cloth2, 0, -THIGH / 2, 0, 0.083, THIGH - 0.13);
    if (side > 0) th.box('poly', l.gear, 0.085, -0.16, 0, 0.045, 0.17, 0.1);
    const sh = new Kit().capsule('cloth', l.cloth2, 0, -SHIN / 2, 0.008, 0.063, SHIN - 0.14).box('poly', l.gear, 0, -0.01, -0.055, 0.105, 0.13, 0.05);
    const ft = new Kit().box('poly', '#1b1a18', 0, 0.035, -0.045, 0.098, 0.075, 0.27).box('poly', '#1b1a18', 0, 0.1, 0.02, 0.105, 0.12, 0.13);
    legs.push([th.build(true), sh.build(true), ft.build(true)]);
  }
  return { torso: t.build(true), head: h.build(true), arms, legs };
}

export class Character {
  readonly root = new Group();
  private readonly body = new Group();
  private readonly torso = new Group();
  private readonly head = new Group();
  private readonly arms: [Object3D, Object3D][] = [];
  private readonly legs: [Object3D, Object3D, Object3D][] = [];
  private readonly hold = new Group();
  private weapon: WeaponModel | null = null;
  private weaponId: WeaponId | null = null;
  private team: Team | null = null;
  private gait = 0;
  private lean = 0;
  private hips = 0.92;
  private legYaw = 0;
  private legsReady = false;

  constructor() {
    this.root.add(this.body);
    this.torso.add(this.head, this.hold);
  }

  private dress(team: Team): void {
    if (this.team === team) return;
    this.team = team;
    let o = OUTFITS.get(team);
    if (!o) { o = tailor(team); OUTFITS.set(team, o); }
    const copy = (x: Object3D): Object3D => x.clone(true);
    this.body.clear(); this.torso.clear(); this.head.clear();
    this.arms.length = this.legs.length = 0;
    this.head.add(copy(o.head));
    this.torso.add(this.head, this.hold, copy(o.torso));
    this.body.add(this.torso);
    for (const [up, lo] of o.arms) { const pair: [Object3D, Object3D] = [copy(up), copy(lo)]; this.arms.push(pair); this.torso.add(...pair); }
    for (const [th, sh, ft] of o.legs) { const leg: [Object3D, Object3D, Object3D] = [copy(th), copy(sh), copy(ft)]; this.legs.push(leg); this.body.add(...leg); }
  }

  private arm(id: WeaponId): void {
    if (this.weaponId === id) return;
    this.weaponId = id;
    this.hold.clear();
    this.weapon = createWeapon(id);
    this.hold.add(this.weapon.root);
  }

  /** World position of the muzzle, for flashes and tracers. */
  muzzle(out: Vector3): Vector3 {
    this.root.updateWorldMatrix(true, true);
    return out.copy(this.weapon?.muzzle ?? UP).applyMatrix4(this.hold.matrixWorld);
  }

  pose(r: RemoteView, dt: number, time: number): void {
    this.dress(r.team); this.arm(r.weapon);
    this.root.position.set(r.x, r.y, r.z);
    this.root.rotation.set(0, r.yaw, 0);
    this.body.position.set(0, 0, 0); this.body.rotation.set(0, 0, 0);

    // Velocity in the character's own frame: -Z is forward.
    const sin = Math.sin(r.yaw), cos = Math.cos(r.yaw);
    const fwd = -(r.vx * sin + r.vz * cos), right = r.vx * cos - r.vz * sin, speed = Math.hypot(fwd, right);
    const smooth = 1 - Math.exp(-dt * 12);
    this.lean += (clamp(speed / 6, 0, 1) * Math.sign(fwd || 1) * 0.09 - this.lean) * smooth;

    const crouch = r.crouch, stride = clamp(speed * 0.17, 0, 0.42) * (1 - crouch * 0.25);
    this.gait += (speed * dt) / Math.max(0.55, stride * 4) * Math.PI * 2;
    const bob = Math.abs(Math.sin(this.gait)) * 0.035 * clamp(speed / 4, 0, 1);
    this.hips += (0.9 - crouch * 0.38 + bob - (r.grounded ? 0 : -0.04) - this.hips) * (1 - Math.exp(-dt * 18));

    // Legs aim where the body travels; the torso keeps facing the target.
    let want = speed > 0.6 ? Math.atan2(-right, fwd) : 0;
    if (Math.abs(want) > Math.PI / 2) want = wrapAngle(want + Math.PI);
    this.legYaw += (want * 0.7 - this.legYaw) * smooth;
    const dirX = speed > 0.1 ? right / speed : 0, dirZ = speed > 0.1 ? -fwd / speed : 0;

    this.torso.position.set(0, this.hips, crouch * 0.05);
    this.torso.rotation.set(-this.lean - crouch * 0.24 + r.pitch * -0.12, this.legYaw * 0.35, 0);

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1, phase = this.gait + (i ? Math.PI : 0);
      const [th, sh, ft] = this.legs[i]!;
      const hip = new Vector3(side * 0.1, this.hips - 0.03, 0);
      const swing = Math.cos(phase) * stride, lift = Math.max(0, -Math.sin(phase)) * stride * 0.5;
      const foot = new Vector3(side * (0.11 + crouch * 0.05) + dirX * swing, 0.09 + lift, dirZ * swing + (i ? 0.07 : -0.07) * (1 + crouch * 2.2));
      if (!r.grounded) foot.set(side * 0.13, 0.2 + (i ? 0.16 : 0), i ? 0.16 : -0.1);
      const pole = new Vector3(side * 0.22 - Math.sin(this.legYaw), 0.1, -Math.cos(this.legYaw));
      limb(th, sh, hip, foot, THIGH, SHIN, pole);
      ft.position.copy(foot).y -= 0.09;
      ft.rotation.set(lift * 1.6 + (r.grounded ? 0 : 0.5), this.legYaw - side * 0.12, 0);
    }
    this.legsReady = true;

    // Aim: hold the weapon at the shoulder and pitch it with the view.
    const pistol = r.weapon === 'pistol', knife = r.weapon === 'knife';
    const kick = Math.max(0, 1 - (time - r.firedAt) / 0.12);
    const pitch = r.pitch + this.lean + crouch * 0.24 + r.pitch * 0.12;
    const sway = r.reloading ? -0.5 : 0, lower = r.using ? -0.9 : 0;
    this.head.position.set(0, 0.575, -0.015 - crouch * 0.03);
    this.head.rotation.set(clamp(pitch * 0.75, -0.8, 0.8), -this.legYaw * 0.35, 0);
    const slash = knife ? Math.sin(Math.min(1, (time - r.firedAt) / 0.28) * Math.PI) : 0;
    this.hold.position.set(knife ? 0.2 - slash * 0.24 : pistol ? 0.03 : 0.11, (pistol ? 0.43 : knife ? 0.33 : 0.38) + pitch * 0.12, (pistol ? -0.42 : knife ? -0.33 - slash * 0.2 : -0.23) + kick * 0.03);
    this.hold.rotation.set(clamp(pitch + sway + lower, -1.4, 1.4) + kick * 0.05, -this.legYaw * 0.35 + (knife ? slash * 0.9 : 0), r.reloading ? 0.25 : 0);

    const w = this.weapon!;
    this.hold.updateMatrix();
    const hr = w.gripR.clone().applyMatrix4(this.hold.matrix), hl = w.gripL.clone().applyMatrix4(this.hold.matrix);
    if (r.reloading) hl.y -= 0.12 + Math.sin(time * 9) * 0.05;
    if (knife) hl.set(-0.2, 0.18, -0.24);
    limb(this.arms[0]![0], this.arms[0]![1], new Vector3(0.225, 0.46, 0), hr, UPPER, FORE, new Vector3(0.7, -1, 0.35));
    limb(this.arms[1]![0], this.arms[1]![1], new Vector3(-0.225, 0.46, 0), hl, UPPER, FORE, new Vector3(-0.8, -1, 0.1));
  }

  /** Collapse in the direction of the killing shot, then lie still. */
  fall(k: Corpse, time: number): void {
    const t = time - k.at;
    if (!this.legsReady || this.team !== k.team) {
      this.pose({
        idx: 0, team: k.team, x: k.x, y: k.y, z: k.z, yaw: k.yaw, pitch: 0, crouch: 0, vx: 0, vz: 0, weapon: k.weapon,
        grounded: true, ads: false, reloading: false, using: false, shielded: false, hp: 0, firedAt: -9, frame: 0, stride: 0,
      }, 1, time);
    }
    const p = clamp(t / 0.75, 0, 1), drop = p * p * (3 - 2 * p), settle = p < 1 ? 0 : Math.exp(-(t - 0.75) * 7) * Math.sin((t - 0.75) * 24) * 0.03;
    // Fall along the shot, expressed in the body's frame.
    const len = Math.hypot(k.dx, k.dz), sin = Math.sin(k.yaw), cos = Math.cos(k.yaw);
    const dx = len > 0.1 ? k.dx / len : sin, dz = len > 0.1 ? k.dz / len : cos;
    const back = dx * sin + dz * cos, side = dx * cos - dz * sin;
    this.root.position.set(k.x + dx * drop * 0.35, k.y, k.z + dz * drop * 0.35);
    this.root.rotation.set(0, k.yaw, 0);
    const lean = (Math.PI / 2) * (drop + settle) * 0.97;
    this.body.quaternion.setFromAxisAngle(a.set(back, 0, -side).normalize(), lean);
    this.body.position.set(0, 0.13 * drop, 0);
    const limp = Math.min(1, p * 1.4);
    // Which way the ground lies, seen from the torso: behind when on the back, in front when face down.
    const g = back >= 0 ? 1 : -1;
    this.torso.rotation.set(-0.1 * limp, 0.2 * limp, 0.12 * limp * Math.sign(side || 1));
    this.head.rotation.set(0.35 * limp, 0.5 * limp * Math.sign(side || 1), 0.2 * limp);
    // The weapon slips out of the hands.
    this.hold.position.set(0.1 + 0.46 * limp, 0.3 + 0.12 * limp, -0.24 + (0.24 + g * 0.1) * limp); this.hold.rotation.set(-1.2 * limp, 0.3 * limp, 1.5 * limp);
    limb(this.arms[0]![0], this.arms[0]![1], new Vector3(0.225, 0.46, 0), new Vector3(0.25 + 0.36 * limp, 0.42 + 0.2 * limp, -0.4 + (0.4 + g * 0.06) * limp), UPPER, FORE, new Vector3(1, -0.7, 0));
    limb(this.arms[1]![0], this.arms[1]![1], new Vector3(-0.225, 0.46, 0), new Vector3(-0.2 - 0.36 * limp, 0.3 - 0.24 * limp, -0.42 + (0.42 + g * 0.06) * limp), UPPER, FORE, new Vector3(-1, 0.2, 0));
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, [th, sh, ft] = this.legs[i]!, foot = new Vector3(s * (0.12 + 0.13 * limp), 0.09 - 0.1 * limp + (i ? 0.14 * limp : 0), g * 0.05 * limp);
      limb(th, sh, new Vector3(s * 0.1, 0.87, 0), foot, THIGH, SHIN, new Vector3(s, 0, -g * 0.3));
      ft.position.copy(foot).y -= 0.09; ft.rotation.set(0.5 * limp, -s * 0.9 * limp, 0);
    }
    this.torso.position.set(0, 0.9, 0);
    // Old bodies sink away instead of blinking out.
    if (t > 14) this.root.position.y -= (t - 14) * 0.25;
  }
}
