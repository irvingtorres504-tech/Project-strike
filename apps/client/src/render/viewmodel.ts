import {
  AdditiveBlending, Box3, DirectionalLight, DoubleSide, Euler, Group, HemisphereLight, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry,
  PointLight, Quaternion, Scene, Vector3, type Object3D,
} from 'three';
import { clamp, isSecondary, lerp, THROW, WEAPONS, type MapDef, type NadeId, type WeaponId } from '@strike/shared';
import type { ViewWeapon } from '../game/game.ts';
import { flashTexture } from './effects.ts';
import { CLOAK_OWN } from './energy.ts';
import { createNade } from './grenades.ts';
import { Kit } from './kit.ts';
import { createWeapon, CYLINDER_Y, type WeaponModel } from './weapons.ts';

const GLOVE = '#24262a';

/** How far each weapon jumps back in metres, how fast it settles, and the size of its muzzle flash. */
const FEEL: Record<WeaponId, { kick: number; settle: number; flash: number }> = {
  rifle: { kick: 0.028, settle: 19, flash: 1 }, carbine: { kick: 0.021, settle: 21, flash: 0 }, smg: { kick: 0.018, settle: 19, flash: 0.8 },
  dmr: { kick: 0.062, settle: 12, flash: 1.2 }, sniper: { kick: 0.09, settle: 9, flash: 1.5 }, shotgun: { kick: 0.08, settle: 9, flash: 1.5 },
  lmg: { kick: 0.025, settle: 17, flash: 1.2 }, pistol: { kick: 0.035, settle: 19, flash: 0.75 }, autopistol: { kick: 0.024, settle: 21, flash: 0.7 },
  revolver: { kick: 0.1, settle: 9.5, flash: 1.25 }, knife: { kick: 0, settle: 19, flash: 0 },
};

/** Gloved hand with its palm around the origin, and a separate forearm running from the wrist along +Z. */
function hand(side: 1 | -1, sleeve: string): { hand: Group; arm: Group } {
  const k = new Kit()
    .box('cloth', GLOVE, side * 0.018, -0.004, 0.012, 0.034, 0.075, 0.078)
    .box('poly', '#3a3d42', side * 0.036, 0.004, 0.012, 0.01, 0.05, 0.05)
    .capsule('cloth', GLOVE, -side * 0.012, 0.036, 0.004, 0.0105, 0.04, 1.2, 0, side * 0.3);
  for (let i = 0; i < 4; i++) {
    const y = 0.024 - i * 0.0195;
    k.capsule('cloth', GLOVE, side * 0.008, y, -0.03, 0.0098, 0.03, 0, 0, Math.PI / 2 + side * 0.15).capsule('cloth', GLOVE, -side * 0.018, y - 0.001, -0.012, 0.0094, 0.022, Math.PI / 2, 0, 0);
  }
  const arm = new Kit()
    .tube('cloth', GLOVE, 0, 0, 0.03, 0.032, 0.05, 'z', 0.029).box('poly', '#3a3d42', 0, 0.026, 0.03, 0.03, 0.01, 0.026)
    .tube('cloth', sleeve, 0, 0, 0.24, 0.056, 0.38, 'z', 0.038).tube('cloth', sleeve, 0, 0, 0.066, 0.043, 0.025);
  return { hand: k.build(), arm: arm.build() };
}

const BACK = new Vector3(0, 0, 1), wrist = new Vector3(), elbow = new Vector3();
/** Lay the forearm from the wrist towards an elbow kept just outside the picture, whatever the weapon does. */
function reach(rig: Object3D, arm: Object3D, h: Object3D, side: 1 | -1, ex: number, ey: number, ez: number): void {
  arm.position.copy(wrist.set(side * 0.02, -0.018, 0.045).applyEuler(h.rotation).add(h.position));
  arm.quaternion.setFromUnitVectors(BACK, rig.worldToLocal(elbow.set(ex, ey, ez)).sub(arm.position).normalize());
  arm.visible = h.visible;
}

const ease = (t: number): number => t * t * (3 - 2 * t);
/** 0→1→0 over [a, b] with flat hold between `c` and `d`. */
const window = (t: number, a: number, c: number, d: number, b: number): number =>
  t <= a || t >= b ? 0 : t < c ? ease((t - a) / (c - a)) : t > d ? ease((b - t) / (b - d)) : 1;

/** The throwing hand at each moment, in front of the camera: position and rotation. */
const PITCH: { t: number; p: [number, number, number]; r: [number, number, number] }[] = [
  { t: 0, p: [0.2, -0.3, -0.3], r: [0.2, 0, 0] }, { t: 0.17, p: [0.185, -0.105, -0.36], r: [0.25, 0.1, 0.15] }, { t: 0.29, p: [0.25, 0.015, -0.24], r: [0.95, 0.15, -0.1] },
  { t: 0.4, p: [0.14, 0.03, -0.46], r: [-0.35, 0.1, 0.1] }, { t: 0.52, p: [0.035, -0.14, -0.5], r: [-1.05, 0.2, 0.3] }, { t: 0.7, p: [0.09, -0.36, -0.34], r: [-0.8, 0, 0.1] },
];
const RELEASE = 1 - THROW.release / THROW.seconds;
/** Hinge the revolver's cylinder swings out on, and the pivot of its hammer. */
const CRANE = { x: -0.011, y: 0.004 }, HAMMER = new Vector3(0, 0.03, 0.02);

const to = new Vector3(), rot = new Quaternion(), turn = new Quaternion(), euler = new Euler(), box = new Box3(), inv = new Matrix4(), mat = new Matrix4();

/** The first-person weapon, drawn in its own scene so it never pokes through walls. */
export class ViewModel {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(54, 1, 0.01, 5);
  private readonly rig = new Group();
  private readonly models = new Map<WeaponId, WeaponModel>();
  private current: WeaponModel | null = null;
  private currentId: WeaponId | null = null;
  private right: Object3D | null = null;
  private left: Object3D | null = null;
  private armR: Object3D | null = null;
  private armL: Object3D | null = null;
  private sleeve = '';
  private readonly nades = new Map<NadeId, Object3D>();
  /** Where the left hand takes hold of the magazine being changed. */
  private readonly grip = { of: null as Object3D | null, at: new Vector3() };
  private readonly sun = new DirectionalLight('#fff', 2);
  private readonly hemi = new HemisphereLight('#cfe0f0', '#6b5d4c', 1);
  private readonly flashLight = new PointLight('#ffb765', 0, 3);
  private readonly flash = new Group();
  private readonly sway = { x: 0, y: 0 };
  private readonly fireFlash = { at: -9, size: 1 };
  private lit = 1;
  private open = 1;

  constructor() {
    this.scene.add(this.rig, this.sun, this.hemi, this.sun.target, this.flashLight);
    const mat = new MeshBasicMaterial({ map: flashTexture(), blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false });
    const star = new Mesh(new PlaneGeometry(0.2, 0.2), mat), side = new Mesh(new PlaneGeometry(0.26, 0.12), mat), side2 = new Mesh(new PlaneGeometry(0.26, 0.12), mat);
    side.rotation.y = Math.PI / 2; side.position.z = -0.07; side2.rotation.set(Math.PI / 2, 0, Math.PI / 2); side2.position.z = -0.07;
    this.flash.add(star, side, side2);
    this.flash.visible = false;
  }

  setMap(def: MapDef): void {
    this.sun.color.set(def.sky.sunColor); this.hemi.color.set(def.sky.ambient); this.hemi.groundColor.set(def.sky.ground);
  }

  /** Suppressed weapons have no flash. */
  fire(time: number, id: WeaponId): void { if (FEEL[id].flash) { this.fireFlash.at = time; this.fireFlash.size = FEEL[id].flash; } }

  private equip(id: WeaponId, sleeve: string): void {
    if (this.sleeve !== sleeve) {
      this.sleeve = sleeve;
      this.nades.clear();
      for (const o of [this.right, this.left, this.armR, this.armL]) if (o) this.rig.remove(o);
      const r = hand(1, sleeve), l = hand(-1, sleeve);
      this.right = r.hand; this.armR = r.arm; this.left = l.hand; this.armL = l.arm;
      this.rig.add(this.right, this.left, this.armR, this.armL);
    }
    if (this.currentId === id) return;
    if (this.current) this.rig.remove(this.current.root);
    let m = this.models.get(id);
    if (!m) { m = createWeapon(id); this.models.set(id, m); }
    this.current = m; this.currentId = id;
    this.rig.add(m.root);
    m.root.add(this.flash);
  }

  /** Where tracers should appear to start, in camera space. */
  muzzleOffset(out: Vector3): Vector3 {
    if (!this.current) return out.set(0.1, -0.1, -0.6);
    this.rig.updateWorldMatrix(true, true);
    return out.copy(this.current.muzzle).applyMatrix4(this.current.root.matrixWorld);
  }

  /** `sleeve` is the colour of the player's clothes. Under Phantom the arms and weapon fade to a shimmer. */
  update(
    dt: number, time: number, v: ViewWeapon, sleeve: string, cloaked: boolean, mouse: { x: number; y: number },
    light: { open: number; sun: boolean; dir: Vector3; intensity: number; ambient: number }, cam: Quaternion, aspect: number,
  ): void {
    this.rig.visible = v.visible;
    if (!v.visible) return;
    this.equip(v.id, sleeve);
    this.scene.overrideMaterial = cloaked ? CLOAK_OWN : null;
    const m = this.current!, def = WEAPONS[v.id], ads = v.ads, free = 1 - ads;
    this.camera.aspect = aspect; this.camera.fov = 54 - ads * 6; this.camera.updateProjectionMatrix();

    // Match the light where the player stands.
    const k = 1 - Math.exp(-dt * 7);
    this.lit += ((light.sun ? 1 : 0) - this.lit) * k; this.open += (light.open - this.open) * k;
    this.sun.intensity = light.intensity * 0.9 * this.lit;
    this.sun.position.copy(light.dir).applyQuaternion(rot.copy(cam).invert());
    this.hemi.intensity = light.ambient * (0.6 + this.open * 1.2);

    // Mouse lag.
    this.sway.x = lerp(this.sway.x, clamp(-mouse.x * 0.0011, -0.045, 0.045), 1 - Math.exp(-dt * 9));
    this.sway.y = lerp(this.sway.y, clamp(mouse.y * 0.0011, -0.04, 0.04), 1 - Math.exp(-dt * 9));
    const sx = this.sway.x * (0.25 + free * 0.75), sy = this.sway.y * (0.25 + free * 0.75);

    const run = clamp(v.speed / 5.5, 0, 1) * (0.12 + free * 0.88);
    const bx = Math.sin(v.bob) * 0.011 * run, by = -Math.abs(Math.cos(v.bob)) * 0.011 * run;
    const idle = Math.sin(time * 1.5) * 0.0018 * free;
    const air = v.grounded ? 0 : 0.012;
    const dip = Math.max(0, 1 - (time - v.landAt) / 0.28);

    const since = time - v.shotAt, gun = v.id !== 'knife', small = isSecondary(v.id), feel = FEEL[v.id];
    const kick = Math.exp(-since * feel.settle) * feel.kick;

    const p = this.rig;
    p.position.set(lerp(m.hip.x, 0, ads) + bx + sx, lerp(m.hip.y, -m.sightY, ads) + by + sy + idle - Math.sin(dip * Math.PI) * 0.02 - air * free, lerp(m.hip.z, m.adsZ, ads) + kick * (1 - ads * 0.45));
    p.rotation.set(kick * (1.1 - ads * 0.75) - sy * 0.8, sx * 1.2 + free * 0.035, bx * 1.6 * free + sx * 1.5);

    // Sprinting: a long gun is carried across the chest, a sidearm low with its muzzle up. Both pump with each step.
    const dash = ease(clamp(v.sprint, 0, 1)) * free;
    if (dash > 0) {
      const step = Math.sin(v.bob), lift = Math.abs(Math.cos(v.bob)), long = gun && !small;
      p.position.x += dash * ((long ? -0.045 : -0.02) + step * 0.026);
      p.position.y += dash * (-0.05 - lift * 0.026);
      p.position.z += dash * (small ? 0.07 : 0.05);
      p.rotation.x += dash * ((small ? 0.62 : gun ? -0.12 : -0.35) + lift * 0.09);
      p.rotation.y += dash * ((small ? 0.35 : gun ? 0.92 : 0.3) + step * 0.09);
      p.rotation.z += dash * ((small ? 0.1 : gun ? 0.34 : 0.2) + step * 0.05);
    }

    // Drawing the weapon swings it up from below.
    const draw = ease(clamp(v.draw, 0, 1));
    p.position.y -= draw * 0.24; p.rotation.x -= draw * 0.9; p.rotation.z += draw * 0.25;

    const hr = this.right!, hl = this.left!;
    hr.position.copy(m.gripR); hr.rotation.set(0.28, 0, 0);
    hl.position.copy(m.gripL);
    if (gun && !small) hl.rotation.set(-0.1, 0.12, -1.15); else hl.rotation.set(0.25, 0.1, -0.25);
    hl.visible = true;
    if (m.mag) { m.mag.position.set(0, 0, 0); m.mag.rotation.set(0, 0, 0); m.mag.visible = true; }
    if (m.action) m.action.position.z = 0;

    if (v.id === 'knife') this.animateKnife(v, since, p, hl);
    else if (v.id === 'revolver') this.animateRevolver(v, m, since, p, hl);
    else {
      // Action cycling: automatics blur, manual weapons are worked by hand after each shot.
      if (m.action) {
        let back = Math.max(0, 1 - since / 0.07);
        if (v.id === 'shotgun') { back = window(since, 0.28, 0.4, 0.44, 0.6); hl.position.z += back * m.actionTravel; }
        if (v.id === 'sniper') {
          back = window(since, 0.5, 0.68, 0.76, 0.96);
          const reach = window(since, 0.34, 0.5, 0.98, 1.16);
          hr.position.lerp(to.set(0.06, 0.05, 0.05 + back * m.actionTravel), reach); hr.rotation.z = -reach * 0.8;
          p.rotation.z += reach * 0.1 * free; p.rotation.x -= reach * 0.05;
        }
        m.action.position.z = back * m.actionTravel;
      }
      if (v.reload >= 0) this.animateReload(v, m, p, hl, def.perShell);
    }
    this.animateThrow(v, p, hr);

    p.updateMatrixWorld();
    reach(p, this.armR!, hr, 1, 0.34, -0.52, 0.06);
    reach(p, this.armL!, hl, -1, -0.32, -0.54, -0.1);

    // Muzzle flash.
    const f = time - this.fireFlash.at, on = f < 0.045 && feel.flash > 0;
    this.flash.visible = on;
    if (on) { this.flash.position.copy(m.muzzle); this.flash.position.z -= 0.02; const s = this.fireFlash.size * (0.75 + ((this.fireFlash.at * 997) % 1) * 0.5) * (1 - ads * 0.35); this.flash.scale.setScalar(s); this.flash.rotation.z = (this.fireFlash.at * 131) % 6.28; }
    this.flashLight.intensity = on ? 1.6 : 0;
    this.flashLight.position.set(p.position.x, p.position.y + 0.12, p.position.z + m.muzzle.z);
  }

  private animateReload(v: ViewWeapon, m: WeaponModel, p: Object3D, hl: Object3D, perShell: boolean): void {
    const t = v.reload;
    if (perShell) {
      // Tilt the port up and thumb a shell in.
      p.rotation.z += 0.42; p.rotation.x += 0.16; p.position.y -= 0.02;
      const feed = window(t, 0.05, 0.55, 0.7, 1);
      hl.position.set(lerp(-0.12, -0.01, feed), lerp(-0.2, -0.045, feed), lerp(0.08, -0.05, feed)); hl.rotation.set(-0.5, 0.4, -0.5);
      return;
    }
    const small = isSecondary(v.id), tilt = window(t, 0, 0.16, 0.82, 1);
    // The machine gun is fed from its left, so that is the side to turn up.
    p.rotation.z += tilt * (v.id === 'lmg' ? -0.5 : small ? 0.35 : 0.5); p.rotation.y += tilt * (v.id === 'lmg' ? 0.2 : 0); p.rotation.x += tilt * 0.22; p.position.y -= tilt * 0.035; p.position.x -= tilt * 0.03;
    const out = clamp((t - 0.12) / 0.18, 0, 1), into = clamp((t - 0.42) / 0.16, 0, 1);
    const drop = into > 0 ? 1 - ease(into) : ease(out);
    if (m.mag) {
      // The empty falls away; the fresh one rides up in the left hand.
      m.mag.position.set(0, -drop * 0.24, drop * (into > 0 ? 0.03 : 0.08)); m.mag.rotation.x = drop * 0.35;
      m.mag.visible = !(out >= 1 && into === 0);
    }
    const toMag = window(t, 0.06, 0.14, 0.62, 0.74), at = this.hold(m, small);
    hl.position.lerp(to.set(at.x - 0.01, at.y - drop * 0.24, at.z + drop * 0.04), toMag);
    hl.rotation.z = lerp(hl.rotation.z, -0.2, toMag);
    const rack = window(t, 0.74, 0.82, 0.86, 0.92);
    if (m.action && v.id !== 'sniper') { m.action.position.z = Math.max(m.action.position.z, rack * m.actionTravel); hl.position.lerp(to.set(0, 0.075, rack * m.actionTravel), window(t, 0.7, 0.78, 0.88, 0.97)); }
  }

  /** A magazine is held around its lower half, or from below when it sits inside the grip. */
  private hold(m: WeaponModel, below: boolean): Vector3 {
    const g = this.grip;
    if (g.of === m.mag && m.mag) return g.at;
    g.of = m.mag;
    if (!m.mag) return g.at.set(0, -0.13, below ? 0.03 : -0.12);
    m.mag.updateWorldMatrix(true, true);
    inv.copy(m.mag.matrixWorld).invert();
    const all = new Box3();
    m.mag.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.geometry.computeBoundingBox();
      all.union(box.copy(o.geometry.boundingBox!).applyMatrix4(mat.multiplyMatrices(inv, o.matrixWorld)));
    });
    return g.at.set((all.min.x + all.max.x) / 2, below ? all.min.y - 0.008 : lerp(all.min.y, all.max.y, 0.4), below ? lerp(all.min.z, all.max.z, 0.65) : (all.min.z + all.max.z) / 2);
  }

  /** Muzzle up, cylinder out to the left, empties shaken loose, six fresh rounds in, and shut. */
  private animateRevolver(v: ViewWeapon, m: WeaponModel, since: number, p: Object3D, hl: Object3D): void {
    // The hammer falls with the shot. The thumb pulls it back again, which turns the cylinder too.
    const cock = ease(clamp((since - 0.1) / 0.2, 0, 1)), t = v.reload;
    if (m.action) { m.action.rotation.x = (cock - 1) * 0.62; m.action.position.copy(HAMMER).sub(to.copy(HAMMER).applyEuler(m.action.rotation)); }
    p.rotation.x += Math.sin(cock * Math.PI) * 0.05;
    let out = 0;
    if (t >= 0) {
      const tilt = window(t, 0, 0.13, 0.8, 1), shake = window(t, 0.26, 0.33, 0.35, 0.42);
      out = window(t, 0.1, 0.22, 0.7, 0.8);
      p.rotation.x += tilt * 0.42 + shake * 0.4; p.rotation.y += tilt * 0.32; p.rotation.z -= tilt * 0.5;
      p.position.x -= tilt * 0.035; p.position.y += tilt * 0.035 + shake * 0.02;
      // The free hand opens it, fetches the rounds from below, feeds them from behind and shuts it.
      const fetch = window(t, 0.36, 0.45, 0.47, 0.56), busy = window(t, 0.06, 0.15, 0.78, 0.9);
      hl.position.lerp(to.set(-0.07, -fetch * 0.24, 0.005 + window(t, 0.42, 0.5, 0.6, 0.68) * 0.035), busy);
      hl.rotation.z = lerp(hl.rotation.z, 0.5, busy);
    }
    if (m.mag) {
      // Turned around its own axis for the next chamber, then around the hinge for loading.
      const spin = (cock - 1) * (Math.PI / 3) + out * 2.1, crane = out * 1.75;
      to.set(CYLINDER_Y * Math.sin(spin) - CRANE.x, CYLINDER_Y * (1 - Math.cos(spin)) - CRANE.y, 0).applyAxisAngle(BACK, crane);
      m.mag.position.set(to.x + CRANE.x, to.y + CRANE.y, 0); m.mag.rotation.z = spin + crane;
    }
  }

  /** The gun drops out of the way in the left hand while the right one throws. */
  private animateThrow(v: ViewWeapon, p: Object3D, hr: Object3D): void {
    const t = v.throwing;
    for (const n of this.nades.values()) n.visible = false;
    if (t < 0) return;
    const away = window(t, 0, 0.16, 0.66, 1), on = window(t, 0, 0.1, 0.7, 1);
    p.position.x -= away * 0.09; p.position.y -= away * 0.15; p.position.z += away * 0.05;
    p.rotation.x -= away * 0.2; p.rotation.y += away * 0.35; p.rotation.z += away * 0.55;
    p.updateMatrixWorld();
    let i = 0;
    while (i < PITCH.length - 2 && t > PITCH[i + 1]!.t) i++;
    const a = PITCH[i]!, b = PITCH[i + 1]!, k = ease(clamp((t - a.t) / (b.t - a.t), 0, 1));
    hr.position.lerp(p.worldToLocal(to.set(lerp(a.p[0], b.p[0], k), lerp(a.p[1], b.p[1], k), lerp(a.p[2], b.p[2], k))), on);
    rot.copy(p.quaternion).invert().multiply(turn.setFromEuler(euler.set(lerp(a.r[0], b.r[0], k), lerp(a.r[1], b.r[1], k), lerp(a.r[2], b.r[2], k))));
    hr.quaternion.slerp(rot, on);
    let n = this.nades.get(v.nade);
    if (!n) { n = createNade(v.nade); n.position.set(-0.024, 0.016, -0.018); this.nades.set(v.nade, n); hr.add(n); }
    n.visible = t < RELEASE;
  }

  private animateKnife(v: ViewWeapon, since: number, p: Object3D, hl: Object3D): void {
    p.rotation.x += 0.35; p.rotation.y += 0.45; p.rotation.z += 0.15;
    hl.position.set(-0.3, -0.06, 0.06); hl.rotation.set(0.4, -0.3, -0.5);
    if (v.shotHeavy) {
      const s = window(since, 0, 0.1, 0.16, 0.55);
      p.position.z -= s * 0.24; p.position.x -= s * 0.12; p.position.y += s * 0.06; p.rotation.x -= s * 0.3; p.rotation.y -= s * 0.4;
    } else {
      const s = clamp(since / 0.3, 0, 1), arc = Math.sin(s * Math.PI);
      p.position.x -= arc * 0.24; p.position.z -= arc * 0.12; p.position.y += arc * 0.03 - s * arc * 0.06; p.rotation.y += arc * 1.1; p.rotation.z += arc * 1.2;
    }
  }
}
