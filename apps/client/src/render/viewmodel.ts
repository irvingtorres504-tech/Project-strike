import {
  AdditiveBlending, DirectionalLight, DoubleSide, Group, HemisphereLight, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, PointLight,
  Quaternion, Scene, Vector3, type Object3D,
} from 'three';
import { clamp, lerp, WEAPONS, type MapDef, type Team, type WeaponId } from '@strike/shared';
import type { ViewWeapon } from '../game/game.ts';
import { flashTexture } from './effects.ts';
import { Kit } from './kit.ts';
import { createWeapon, type WeaponModel } from './weapons.ts';

const SLEEVE: Record<Team, string> = { attackers: '#7c5f3a', defenders: '#44586a', none: '#5d6152' };
const GLOVE = '#24262a';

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
  private team: Team | null = null;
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

  fire(time: number, id: WeaponId): void { this.fireFlash.at = time; this.fireFlash.size = id === 'shotgun' || id === 'sniper' ? 1.5 : id === 'pistol' ? 0.75 : id === 'smg' ? 0.8 : 1; }

  private equip(id: WeaponId, team: Team): void {
    if (this.team !== team) {
      this.team = team;
      for (const o of [this.right, this.left, this.armR, this.armL]) if (o) this.rig.remove(o);
      const r = hand(1, SLEEVE[team]), l = hand(-1, SLEEVE[team]);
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

  update(dt: number, time: number, v: ViewWeapon, team: Team, mouse: { x: number; y: number }, light: { open: number; sun: boolean; dir: Vector3; intensity: number; ambient: number }, cam: Quaternion, aspect: number): void {
    this.rig.visible = v.visible;
    if (!v.visible) return;
    this.equip(v.id, team);
    const m = this.current!, def = WEAPONS[v.id], ads = v.ads, free = 1 - ads;
    this.camera.aspect = aspect; this.camera.fov = 54 - ads * 6; this.camera.updateProjectionMatrix();

    // Match the light where the player stands.
    const k = 1 - Math.exp(-dt * 7);
    this.lit += ((light.sun ? 1 : 0) - this.lit) * k; this.open += (light.open - this.open) * k;
    this.sun.intensity = light.intensity * 0.9 * this.lit;
    this.sun.position.copy(light.dir).applyQuaternion(cam.clone().invert());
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

    const since = time - v.shotAt, gun = v.id !== 'knife';
    const punch = { rifle: 0.028, smg: 0.018, sniper: 0.09, shotgun: 0.08, pistol: 0.035, knife: 0 }[v.id];
    const kick = gun ? Math.exp(-since * (v.id === 'sniper' || v.id === 'shotgun' ? 9 : 19)) * punch : 0;

    const p = this.rig;
    p.position.set(lerp(m.hip.x, 0, ads) + bx + sx, lerp(m.hip.y, -m.sightY, ads) + by + sy + idle - Math.sin(dip * Math.PI) * 0.02 - air * free, lerp(m.hip.z, m.adsZ, ads) + kick * (1 - ads * 0.45));
    p.rotation.set(kick * (1.1 - ads * 0.75) - sy * 0.8, sx * 1.2 + free * 0.035, bx * 1.6 * free + sx * 1.5);

    // Drawing the weapon swings it up from below.
    const draw = ease(clamp(v.draw, 0, 1));
    p.position.y -= draw * 0.24; p.rotation.x -= draw * 0.9; p.rotation.z += draw * 0.25;

    const hr = this.right!, hl = this.left!;
    hr.position.copy(m.gripR); hr.rotation.set(0.28, 0, 0);
    hl.position.copy(m.gripL);
    if (gun && v.id !== 'pistol') hl.rotation.set(-0.1, 0.12, -1.15); else hl.rotation.set(0.25, 0.1, -0.25);
    hl.visible = true;
    if (m.mag) { m.mag.position.set(0, 0, 0); m.mag.rotation.set(0, 0, 0); m.mag.visible = true; }
    if (m.action) m.action.position.z = 0;

    if (v.id === 'knife') this.animateKnife(v, since, p, hl);
    else {
      // Action cycling: automatics blur, manual weapons are worked by hand after each shot.
      if (m.action) {
        let back = Math.max(0, 1 - since / 0.07);
        if (v.id === 'shotgun') { back = window(since, 0.28, 0.4, 0.44, 0.6); hl.position.z += back * m.actionTravel; }
        if (v.id === 'sniper') {
          back = window(since, 0.5, 0.68, 0.76, 0.96);
          const reach = window(since, 0.34, 0.5, 0.98, 1.16);
          hr.position.lerp(new Vector3(0.06, 0.05, 0.05 + back * m.actionTravel), reach); hr.rotation.z = -reach * 0.8;
          p.rotation.z += reach * 0.1 * free; p.rotation.x -= reach * 0.05;
        }
        m.action.position.z = back * m.actionTravel;
      }
      if (v.reload >= 0) this.animateReload(v, m, p, hl, def.perShell);
    }

    p.updateMatrixWorld();
    reach(p, this.armR!, hr, 1, 0.34, -0.52, 0.06);
    reach(p, this.armL!, hl, -1, -0.32, -0.54, -0.1);

    // Muzzle flash.
    const f = time - this.fireFlash.at, on = f < 0.045 && gun;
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
    const tilt = window(t, 0, 0.16, 0.82, 1);
    p.rotation.z += tilt * (v.id === 'pistol' ? 0.35 : 0.5); p.rotation.x += tilt * 0.22; p.position.y -= tilt * 0.035; p.position.x -= tilt * 0.03;
    const out = clamp((t - 0.12) / 0.18, 0, 1), into = clamp((t - 0.42) / 0.16, 0, 1);
    const drop = into > 0 ? 1 - ease(into) : ease(out);
    if (m.mag) {
      // The empty falls away; the fresh one rides up in the left hand.
      m.mag.position.set(0, -drop * 0.24, drop * (into > 0 ? 0.03 : 0.08)); m.mag.rotation.x = drop * 0.35;
      m.mag.visible = !(out >= 1 && into === 0);
    }
    const seat = new Vector3(0, v.id === 'pistol' ? -0.13 : -0.13, v.id === 'pistol' ? 0.03 : -0.12);
    const toMag = window(t, 0.06, 0.14, 0.62, 0.74);
    hl.position.lerp(new Vector3(seat.x - 0.01, seat.y - drop * 0.24, seat.z + drop * 0.04), toMag);
    hl.rotation.z = lerp(hl.rotation.z, -0.2, toMag);
    const rack = window(t, 0.74, 0.82, 0.86, 0.92);
    if (m.action && v.id !== 'sniper') { m.action.position.z = Math.max(m.action.position.z, rack * m.actionTravel); hl.position.lerp(new Vector3(0.0, 0.075, 0.0 + rack * m.actionTravel), window(t, 0.7, 0.78, 0.88, 0.97)); }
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
