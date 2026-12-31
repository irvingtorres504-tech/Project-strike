import { FogExp2, Group, Mesh, MeshBasicMaterial, PointLight, SphereGeometry, Vector3, type PerspectiveCamera } from 'three';
import { bodyHeight, BombState, loadMap, type Vec3 } from '@strike/shared';
import { game } from '../game/game.ts';
import { input } from '../game/input.ts';
import { me } from '../state/app.ts';
import { probe } from './bake.ts';
import { Character, sleeveOf } from './character.ts';
import { Clouds } from './clouds.ts';
import { Effects } from './effects.ts';
import { CLOCK, SHIELD } from './energy.ts';
import { Items } from './items.ts';
import { Kit } from './kit.ts';
import { ViewModel } from './viewmodel.ts';
import type { World } from './world.ts';

const tmp = new Vector3(), sunDir = new Vector3();
const bubble = new SphereGeometry(1, 28, 18);

/** Other players, bodies, the charge, everything lying around and every short-lived effect. */
export class Actors {
  readonly group = new Group();
  readonly effects = new Effects();
  readonly view = new ViewModel();
  private readonly items = new Items();
  private readonly clouds = new Clouds();
  private readonly live = new Map<number, Character>();
  private readonly dead = new Map<number, Character>();
  private readonly spare: Character[] = [];
  private readonly bomb = new Group();
  private readonly bombLight = new PointLight('#ff3020', 0, 5, 1.6);
  private readonly bombLamp: Mesh;
  private readonly shields = new Map<number, Mesh>();
  private open = 1; private inSun = true; private probeAt = 0;

  constructor() {
    // The light stays in the scene even when dark: changing the number of lights rebuilds every shader.
    this.group.add(this.effects.group, this.items.group, this.clouds.group, this.bomb, this.bombLight);
    const k = new Kit()
      .box('poly', '#33372c', 0, 0.09, 0, 0.42, 0.16, 0.3).box('poly', '#1b1d18', 0, 0.175, 0.02, 0.36, 0.02, 0.22)
      .tube('metal', '#8f7434', -0.1, 0.2, 0.05, 0.035, 0.3, 'x').tube('metal', '#8f7434', -0.1, 0.2, -0.03, 0.035, 0.3, 'x')
      .box('metal', '#101214', 0.12, 0.195, 0, 0.11, 0.03, 0.16).box('poly', '#c9702a', 0, 0.09, 0.152, 0.3, 0.03, 0.006).box('poly', '#c9702a', 0, 0.09, -0.152, 0.3, 0.03, 0.006);
    for (let i = 0; i < 9; i++) k.box('poly', '#c8ccc6', 0.09 + (i % 3) * 0.03, 0.213, 0.005 + Math.floor(i / 3) * 0.028, 0.02, 0.008, 0.018);
    this.bombLamp = new Mesh(new SphereGeometry(0.018, 10, 8), new MeshBasicMaterial({ color: '#ff3322' }));
    this.bombLamp.position.set(0.12, 0.222, -0.05);
    this.bomb.add(k.build(true), this.bombLamp);
    this.bomb.visible = false;
  }

  private take(): Character {
    const c = this.spare.pop() ?? new Character();
    this.group.add(c.root);
    return c;
  }
  private drop(c: Character): void { this.group.remove(c.root); this.spare.push(c); }

  reset(): void {
    for (const c of [...this.live.values(), ...this.dead.values()]) this.drop(c);
    this.live.clear(); this.dead.clear(); this.effects.clear(); this.items.clear(); this.clouds.clear();
    for (const m of this.shields.values()) m.visible = false;
    this.bomb.visible = false; this.bombLight.intensity = 0; this.probeAt = 0;
  }

  private readonly muzzle = (idx: number, out: Vector3): Vector3 => {
    const c = this.live.get(idx);
    if (c) return c.muzzle(out);
    // Our own shots start at the first-person barrel, projected out into the world.
    this.view.muzzleOffset(out);
    return out.applyQuaternion(this.camera!.quaternion).add(this.camera!.position);
  };
  private camera: PerspectiveCamera | null = null;

  update(dt: number, camera: PerspectiveCamera, world: World, height: number, fog: FogExp2 | null): void {
    this.camera = camera;
    const t = game.time, { rays } = loadMap(world.id), tick = game.serverTick;
    CLOCK.value = t;
    for (const [idx, r] of game.remotes) {
      let c = this.live.get(idx);
      if (!c) { c = this.take(); this.live.set(idx, c); }
      c.pose(r, dt, t);
      c.reveal(r.revealedUntil > t);
      // Someone we are watching from inside their own head would block the view.
      c.root.visible = tmp.set(r.x, r.y + 1.3, r.z).distanceToSquared(camera.position) > 0.35;
      this.shield(idx, r.shielded && !r.cloaked && c.root.visible, r, r.crouch);
    }
    for (const [idx, c] of this.live) if (!game.remotes.has(idx)) {
      this.live.delete(idx); this.shield(idx, false);
      // Hand the standing model over to its corpse so the fall starts from the same pose.
      this.drop(c);
    }
    for (const k of game.corpses) {
      let c = this.dead.get(k.id);
      if (!c) { c = this.take(); this.dead.set(k.id, c); }
      c.fall(k, t);
      c.root.visible = tmp.set(k.x, k.y + 0.4, k.z).distanceToSquared(camera.position) > 0.6;
    }
    for (const [id, c] of this.dead) if (!game.corpses.some((k) => k.id === id && (k.keep || t - k.at < 17))) { this.dead.delete(id); this.drop(c); }

    const b = game.bomb, shown = b.state === BombState.Dropped || b.state === BombState.Planted || b.state === BombState.Defused;
    this.bomb.visible = shown;
    if (!shown) this.bombLight.intensity = 0;
    else {
      this.bomb.position.set(b.x, b.y, b.z); this.bombLight.position.set(b.x + 0.12, b.y + 0.4, b.z);
      const planted = b.state === BombState.Planted, rate = planted ? Math.max(0.1, Math.min(1, b.timer / 1680)) : 1.6;
      const blink = (t % rate) / rate < 0.35 && b.state !== BombState.Defused;
      (this.bombLamp.material as MeshBasicMaterial).color.set(b.state === BombState.Defused ? '#39e07a' : blink ? '#ff3a24' : '#3a0b08');
      this.bombLight.intensity = blink ? (planted ? 3 : 1) : 0;
    }

    for (const f of game.fx) {
      if (f.t === 'flash' && f.shooter === game.myIdx) this.view.fire(t, f.weapon);
      this.effects.handle(f, this.muzzle, (p) => { const h = rays.raycast(p, { x: 0, y: -1, z: 0 }, 20); return h ? p.y - h.t : 0; });
    }
    game.fx.length = 0;
    const { guns, crates, clouds } = game.items;
    this.items.update({
      guns, crates, nades: game.nades, strikes: game.strikes, zone: game.zone, corpses: game.corpses,
      eye: camera.position, def: world.def, rays, tick, time: t, dt, effects: this.effects,
    });
    this.clouds.update(clouds, tick, t, camera, world.def, rays, this.effects, fog);
    this.effects.update(dt, camera, height / (2 * Math.tan((camera.fov * Math.PI) / 360)));

    // Sample the light around the player a few times a second for the first-person weapon.
    const sky = world.def.sky;
    sunDir.set(...sky.sun).normalize();
    if (t > this.probeAt) { this.probeAt = t + 0.12; this.open = probe(world.id, game.cam); this.inSun = rays.raycast(game.cam, sunDir, 70) === null; }
    this.view.update(
      dt, t, game.view, sleeveOf(me()?.team ?? 'none', Math.max(0, game.myIdx)), (game.last?.self?.cloak ?? 0) > 0, { x: input.dx, y: input.dy },
      { open: this.open, sun: this.inSun, dir: sunDir, intensity: sky.sunIntensity, ambient: sky.ambientIntensity }, camera.quaternion, camera.aspect,
    );
    input.dx = input.dy = 0;
  }

  /** Bubble around a player who has just appeared or carries an Aegis. */
  private shield(idx: number, on: boolean, at?: Vec3, crouch = 0): void {
    let m = this.shields.get(idx);
    if (!on || !at) { if (m) m.visible = false; return; }
    if (!m) { m = new Mesh(bubble, SHIELD); m.renderOrder = 5; this.shields.set(idx, m); this.group.add(m); }
    const h = bodyHeight(crouch) * 0.58;
    m.visible = true; m.position.set(at.x, at.y + h * 0.92, at.z); m.scale.set(0.66, h, 0.66);
  }
}
