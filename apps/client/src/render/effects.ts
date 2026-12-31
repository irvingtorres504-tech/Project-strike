import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, DynamicDrawUsage, Group, InstancedMesh, Matrix4, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, NormalBlending, Object3D, PlaneGeometry, PointLight, Points, Quaternion, ShaderMaterial, Vector3,
} from 'three';
import { WEAPONS, type NadeId, type Vec3, type WeaponId } from '@strike/shared';
import type { Fx } from '../game/game.ts';

let flashTex: CanvasTexture | null = null;
/** Star-shaped muzzle flash, shared by first and third person. */
export function flashTexture(): CanvasTexture {
  if (flashTex) return flashTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.translate(64, 64);
  const core = g.createRadialGradient(0, 0, 0, 0, 0, 60);
  core.addColorStop(0, 'rgba(255,250,225,1)'); core.addColorStop(0.22, 'rgba(255,205,115,0.85)'); core.addColorStop(0.55, 'rgba(255,125,40,0.22)'); core.addColorStop(1, 'rgba(255,90,20,0)');
  g.fillStyle = core; g.beginPath(); g.arc(0, 0, 60, 0, 7); g.fill();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 7; i++) {
    g.save(); g.rotate((i / 7) * Math.PI * 2 + (i % 2) * 0.2);
    const l = 38 + (i % 3) * 11, s = g.createLinearGradient(0, 0, l, 0);
    s.addColorStop(0, 'rgba(255,225,160,0.9)'); s.addColorStop(1, 'rgba(255,130,40,0)');
    g.fillStyle = s; g.beginPath(); g.moveTo(0, -7); g.lineTo(l, 0); g.lineTo(0, 7); g.fill(); g.restore();
  }
  flashTex = new CanvasTexture(c);
  return flashTex;
}

/** Expanding ring: a bright front with a soft tail behind it. */
function ringTexture(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!, r = g.createRadialGradient(128, 128, 0, 128, 128, 127);
  r.addColorStop(0, 'rgba(255,255,255,0)'); r.addColorStop(0.62, 'rgba(255,255,255,0.05)'); r.addColorStop(0.86, 'rgba(255,255,255,0.42)'); r.addColorStop(0.93, 'rgba(255,255,255,1)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 256, 256);
  return new CanvasTexture(c);
}

/** What an explosion leaves on the ground. */
function scorchTexture(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.translate(64, 64);
  const core = g.createRadialGradient(0, 0, 0, 0, 0, 48);
  core.addColorStop(0, 'rgba(8,7,6,0.92)'); core.addColorStop(0.45, 'rgba(14,12,10,0.7)'); core.addColorStop(1, 'rgba(20,17,14,0)');
  g.fillStyle = core; g.fillRect(-64, -64, 128, 128);
  for (let i = 0; i < 46; i++) {
    const l = 30 + ((i * 37) % 33), s = g.createLinearGradient(0, 0, l, 0);
    s.addColorStop(0, 'rgba(10,9,8,0.4)'); s.addColorStop(1, 'rgba(16,14,12,0)');
    g.save(); g.rotate(i * 2.4); g.fillStyle = s; g.beginPath(); g.moveTo(0, -3.4); g.lineTo(l, 0); g.lineTo(0, 3.4); g.fill(); g.restore();
  }
  return new CanvasTexture(c);
}

function holeTexture(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 30);
  r.addColorStop(0, 'rgba(6,6,6,1)'); r.addColorStop(0.24, 'rgba(12,11,10,0.95)'); r.addColorStop(0.34, 'rgba(90,84,76,0.6)'); r.addColorStop(0.6, 'rgba(50,46,42,0.28)'); r.addColorStop(1, 'rgba(40,38,36,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

const MAX = 1400;

/** Soft round particles in one draw call. */
class Particles {
  readonly points: Points;
  private readonly pos = new Float32Array(MAX * 3);
  private readonly col = new Float32Array(MAX * 4);
  private readonly size = new Float32Array(MAX);
  private readonly v = new Float32Array(MAX * 3);
  /** life, total life, gravity, drag, growth, base alpha */
  private readonly s = new Float32Array(MAX * 6);
  private next = 0;
  private readonly material: ShaderMaterial;

  constructor(additive: boolean) {
    const g = new BufferGeometry();
    for (const [n, a, k] of [['position', this.pos, 3], ['tint', this.col, 4], ['size', this.size, 1]] as const) {
      const b = new BufferAttribute(a, k); b.setUsage(DynamicDrawUsage); g.setAttribute(n, b);
    }
    this.material = new ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? AdditiveBlending : NormalBlending, uniforms: { scale: { value: 500 } },
      vertexShader: 'attribute float size; attribute vec4 tint; uniform float scale; varying vec4 c; void main(){ c = tint; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = size * scale / max(0.1, -p.z); }',
      fragmentShader: 'varying vec4 c; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = c.a * (1.0 - smoothstep(0.35, 1.0, d)); if (a < 0.004) discard; gl_FragColor = vec4(c.rgb, a);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
    });
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
  }

  spawn(p: Vec3, v: [number, number, number], color: Color, alpha: number, size: number, life: number, gravity = 0, drag = 0, grow = 0): void {
    const i = this.next; this.next = (this.next + 1) % MAX;
    this.pos.set([p.x, p.y, p.z], i * 3); this.v.set(v, i * 3);
    this.col.set([color.r, color.g, color.b, alpha], i * 4);
    this.size[i] = size; this.s.set([life, life, gravity, drag, grow, alpha], i * 6);
  }

  clear(): void { this.s.fill(0); this.col.fill(0); this.size.fill(0); }

  update(dt: number, scale: number): void {
    this.material.uniforms.scale!.value = scale;
    for (let i = 0; i < MAX; i++) {
      const j = i * 6;
      if (this.s[j]! <= 0) continue;
      this.s[j]! -= dt;
      if (this.s[j]! <= 0) { this.col[i * 4 + 3] = 0; this.size[i] = 0; continue; }
      const drag = Math.exp(-this.s[j + 3]! * dt), k = i * 3;
      this.v[k]! *= drag; this.v[k + 1] = this.v[k + 1]! * drag - this.s[j + 2]! * dt; this.v[k + 2]! *= drag;
      this.pos[k]! += this.v[k]! * dt; this.pos[k + 1]! += this.v[k + 1]! * dt; this.pos[k + 2]! += this.v[k + 2]! * dt;
      this.size[i]! += this.s[j + 4]! * dt;
      const f = this.s[j]! / this.s[j + 1]!;
      this.col[i * 4 + 3] = this.s[j + 5]! * Math.min(1, f * 1.6);
    }
    for (const n of ['position', 'tint', 'size']) this.points.geometry.attributes[n]!.needsUpdate = true;
  }
}

const TRACERS = 48, HOLES = 160, CASINGS = 40, SCORCHES = 14, RINGS = 10;
const m4 = new Matrix4(), q = new Quaternion(), s3 = new Vector3(), p3 = new Vector3(), d3 = new Vector3(), Z = new Vector3(0, 0, 1), UP = new Vector3(0, 1, 0);
const HIDDEN = new Matrix4().makeScale(0, 0, 0);
const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
/** A random direction, hardly ever into the ground. */
const ball = (): [number, number, number] => { const a = rnd(0, 6.283), u = rnd(-0.15, 1), r = Math.sqrt(1 - Math.min(1, u * u)); return [Math.cos(a) * r, u, Math.sin(a) * r]; };

/** Muzzle flash and spent case of each weapon, relative to the rifle's. A revolver keeps its cases. */
const FLASH: Partial<Record<WeaponId, number>> = { sniper: 1.7, shotgun: 1.7, dmr: 1.35, revolver: 1.3, lmg: 1.2, autopistol: 0.8 };
const CASE: Partial<Record<WeaponId, number>> = { pistol: 0.8, smg: 0.8, autopistol: 0.8, dmr: 1.3, lmg: 1.15, sniper: 1.6, shotgun: 1.9 };

const DUST: Record<string, string> = { sand: '#cbb284', sandstone: '#c7a673', plaster: '#d9c9a6', plasterDark: '#b7a384', brick: '#9c6551', wood: '#94744d', crate: '#a2814f', asphalt: '#5f5f60', canvas: '#a3916d' };

/** Tracers, impacts, blood, casings, flashes and everything that explodes, all from fixed pools. */
export class Effects {
  readonly group = new Group();
  private readonly smoke = new Particles(false);
  private readonly spark = new Particles(true);
  private readonly tracers: InstancedMesh;
  private readonly trace = Array.from({ length: TRACERS }, () => ({ from: new Vector3(), dir: new Vector3(), len: 0, t: 1e9 }));
  private readonly holes: InstancedMesh;
  private readonly casings: InstancedMesh;
  private readonly shells = Array.from({ length: CASINGS }, () => ({ p: new Vector3(), v: new Vector3(), r: new Vector3(), w: new Vector3(), life: 0, floor: 0, scale: 1 }));
  private readonly scorches: InstancedMesh;
  private readonly flashes: { mesh: Mesh<PlaneGeometry, MeshBasicMaterial>; t: number; life: number }[] = [];
  private readonly rings: { mesh: Mesh<PlaneGeometry, MeshBasicMaterial>; t: number; life: number; size: number; flat: boolean }[] = [];
  private readonly light = new PointLight('#ffb765', 0, 14, 1.8);
  /** One light for everything that goes off. The latest one has it. */
  private readonly blast = new PointLight('#ff9d4d', 0, 60, 1.4);
  private nTrace = 0; private nHole = 0; private nShell = 0; private nFlash = 0; private nScorch = 0; private nRing = 0;
  private lightT = 0; private blastT = 0; private blastPower = 0; private blastFade = 1.6;
  private readonly c = new Color();

  constructor() {
    const box = new BoxGeometry(0.014, 0.014, 1); box.translate(0, 0, 0.5);
    this.tracers = new InstancedMesh(box, new MeshBasicMaterial({ color: '#ffd79a', transparent: true, opacity: 0.75, blending: AdditiveBlending, depthWrite: false, toneMapped: false }), TRACERS);
    this.holes = new InstancedMesh(new PlaneGeometry(0.11, 0.11), new MeshStandardMaterial({ map: holeTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 1 }), HOLES);
    this.casings = new InstancedMesh(new BoxGeometry(0.008, 0.008, 0.026), new MeshStandardMaterial({ color: '#c89b46', roughness: 0.35, metalness: 0.7 }), CASINGS);
    this.scorches = new InstancedMesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new MeshBasicMaterial({ map: scorchTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }), SCORCHES);
    for (const [m, n] of [[this.tracers, TRACERS], [this.holes, HOLES], [this.casings, CASINGS], [this.scorches, SCORCHES]] as const) { for (let i = 0; i < n; i++) m.setMatrixAt(i, HIDDEN); m.frustumCulled = false; this.group.add(m); }
    // Clouds are drawn third and hide what is behind them, so whatever may fly in front of one comes later.
    this.holes.renderOrder = this.scorches.renderOrder = 2; this.tracers.renderOrder = 6;
    const glow = (map: CanvasTexture): MeshBasicMaterial => new MeshBasicMaterial({ map, blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false });
    const plane = new PlaneGeometry(0.5, 0.5), wide = new PlaneGeometry(2, 2), ring = ringTexture();
    for (let i = 0; i < 10; i++) { const mesh = new Mesh(plane, glow(flashTexture())); mesh.visible = false; mesh.renderOrder = 7; this.group.add(mesh); this.flashes.push({ mesh, t: 0, life: 0 }); }
    for (let i = 0; i < RINGS; i++) { const mesh = new Mesh(wide, glow(ring)); mesh.visible = false; mesh.renderOrder = 7; this.group.add(mesh); this.rings.push({ mesh, t: 0, life: 0, size: 1, flat: true }); }
    this.group.add(this.smoke.points, this.spark.points, this.light, this.blast);
  }

  clear(): void {
    for (const [m, n] of [[this.holes, HOLES], [this.casings, CASINGS], [this.scorches, SCORCHES]] as const) { for (let i = 0; i < n; i++) m.setMatrixAt(i, HIDDEN); m.instanceMatrix.needsUpdate = true; }
    for (const s of this.shells) s.life = 0;
    for (const t of this.trace) t.t = 1e9;
    for (const f of [...this.flashes, ...this.rings]) f.mesh.visible = false;
    this.smoke.clear(); this.spark.clear();
    this.lightT = this.blastT = 0;
  }

  /** A star that faces the camera for a moment. */
  private star(p: Vec3, size: number, life: number, color = '#ffffff'): void {
    const e = this.flashes[this.nFlash]!; this.nFlash = (this.nFlash + 1) % this.flashes.length;
    e.mesh.position.set(p.x, p.y, p.z); e.mesh.scale.setScalar(size); e.mesh.material.color.set(color); e.t = 0; e.life = life; e.mesh.visible = true;
  }

  /** A ring running outwards, along the ground or facing the camera. */
  private ring(p: Vec3, size: number, life: number, color: string, flat: boolean): void {
    const e = this.rings[this.nRing]!; this.nRing = (this.nRing + 1) % RINGS;
    e.mesh.position.set(p.x, p.y, p.z); e.mesh.material.color.set(color); e.t = 0; e.life = life; e.size = size; e.flat = flat; e.mesh.visible = true;
    e.mesh.scale.setScalar(0.01);
    if (flat) e.mesh.rotation.set(-Math.PI / 2, 0, 0);
  }

  private flare(p: Vec3, color: string, power: number, fade: number): void {
    this.blast.position.set(p.x, p.y, p.z); this.blast.color.set(color); this.blastT = 1; this.blastPower = power; this.blastFade = fade;
  }

  /** `muzzle` resolves where a shooter's barrel currently is. */
  handle(f: Fx, muzzle: (shooter: number, out: Vector3) => Vector3, floorAt: (p: Vec3) => number): void {
    switch (f.t) {
      case 'tracer': {
        const t = this.trace[this.nTrace]!; this.nTrace = (this.nTrace + 1) % TRACERS;
        muzzle(f.shooter, t.from);
        t.dir.set(f.to.x, f.to.y, f.to.z).sub(t.from); t.len = t.dir.length(); t.dir.normalize(); t.t = t.len > 2 ? 0 : 1e9;
        break;
      }
      case 'flash': {
        muzzle(f.shooter, p3);
        // A suppressed shot only leaves a wisp of smoke.
        if (!WEAPONS[f.weapon].silent) {
          this.light.position.copy(p3); this.lightT = 1;
          if (f.at) this.star(p3, rnd(0.8, 1.4) * (FLASH[f.weapon] ?? 1), 0.05);
        }
        this.c.set('#a7a39c');
        this.smoke.spawn(p3, [rnd(-0.2, 0.2), rnd(0.2, 0.5), rnd(-0.2, 0.2)], this.c, 0.1, 0.12, 0.6, -0.3, 2, 0.5);
        break;
      }
      case 'casing': {
        if (f.weapon === 'revolver') break;
        const s = this.shells[this.nShell]!; this.nShell = (this.nShell + 1) % CASINGS;
        const rx = Math.cos(f.yaw), rz = -Math.sin(f.yaw);
        s.p.set(f.at.x, f.at.y, f.at.z); s.v.set(rx * rnd(1.4, 2.4), rnd(1.6, 2.6), rz * rnd(1.4, 2.4)); s.r.set(rnd(0, 6), rnd(0, 6), 0); s.w.set(rnd(-20, 20), rnd(-20, 20), rnd(-20, 20));
        s.life = 5; s.floor = floorAt(f.at) + 0.006; s.scale = CASE[f.weapon] ?? 1;
        break;
      }
      case 'impact': {
        d3.set(f.n.x, f.n.y, f.n.z);
        q.setFromUnitVectors(Z, d3);
        const size = rnd(0.75, 1.25);
        m4.compose(p3.set(f.at.x, f.at.y, f.at.z).addScaledVector(d3, 0.006), q, s3.set(size, size, size));
        this.holes.setMatrixAt(this.nHole, m4); this.nHole = (this.nHole + 1) % HOLES; this.holes.instanceMatrix.needsUpdate = true;
        const metal = f.mat === 'steel' || f.mat === 'grate' || f.mat === 'corrugated' || f.mat === 'olive' || f.mat === 'rust' || f.mat.startsWith('container');
        this.c.set(DUST[f.mat] ?? '#9a968e');
        for (let i = 0; i < 5; i++) this.smoke.spawn(p3, [f.n.x * rnd(0.4, 1.8) + rnd(-0.5, 0.5), f.n.y * rnd(0.4, 1.8) + rnd(-0.1, 0.8), f.n.z * rnd(0.4, 1.8) + rnd(-0.5, 0.5)], this.c, 0.34, 0.07, rnd(0.35, 0.8), 0.6, 3.2, 0.42);
        this.c.set(metal ? '#ffcf7a' : '#c9a36a');
        for (let i = 0; i < (metal ? 9 : 3); i++) this.spark.spawn(p3, [f.n.x * rnd(1, 5) + rnd(-2, 2), f.n.y * rnd(1, 5) + rnd(-1, 3), f.n.z * rnd(1, 5) + rnd(-2, 2)], this.c, metal ? 1 : 0.5, 0.02, rnd(0.12, 0.32), 9, 1);
        break;
      }
      case 'blood':
        this.c.set('#6d0f0d');
        for (let i = 0; i < 12; i++) this.smoke.spawn(f.at, [rnd(-1.3, 1.3), rnd(-0.4, 1.7), rnd(-1.3, 1.3)], this.c, 0.75, rnd(0.03, 0.09), rnd(0.25, 0.55), 5, 2, 0.18);
        break;
      case 'dust': this.dust(f.at, 8, 1.2); break;
      case 'explosion': this.explode(f.at); break;
      case 'blast': this.burst(f.at, f.size, floorAt); break;
      case 'flashbang': this.flashbang(f.at); break;
      case 'burst': this.spell(f.at, f.color); break;
    }
  }

  /** Kicked-up dust running outwards along the ground. */
  dust(at: Vec3, n: number, speed: number): void {
    this.c.set('#a39a88');
    for (let i = 0; i < n; i++) {
      const a = rnd(0, 6.283), k = rnd(0.35, 1) * speed;
      this.smoke.spawn(at, [Math.cos(a) * k, rnd(0.1, 0.4) * (0.5 + speed * 0.4), Math.sin(a) * k], this.c, speed > 2 ? 0.34 : 0.2, 0.14 * (0.6 + speed * 0.35), rnd(0.4, 0.8) * (0.7 + speed * 0.3), 0, 3, 0.5 * (0.5 + speed * 0.42));
    }
  }

  /** The faint line a grenade draws through the air. */
  trail(at: Vec3, kind: NadeId): void {
    this.c.set(kind === 'smoke' ? '#c4c8c6' : '#d9dcdc');
    this.smoke.spawn(at, [rnd(-0.1, 0.1), rnd(0, 0.15), rnd(-0.1, 0.1)], this.c, kind === 'smoke' ? 0.26 : 0.13, 0.07, kind === 'smoke' ? 0.75 : 0.45, -0.1, 1, kind === 'smoke' ? 0.4 : 0.16);
  }

  /** Exhaust of a jet or the wake of a falling bomb. */
  wake(at: Vec3, size: number, life: number): void {
    this.c.set('#dfe4e8');
    this.smoke.spawn(at, [rnd(-0.4, 0.4), rnd(-0.2, 0.3), rnd(-0.4, 0.4)], this.c, 0.3, size, life, 0, 0.6, size * 0.9);
  }

  /** Sparks and dark smoke rising from burning ground. */
  ember(at: Vec3, radius: number): void {
    const a = rnd(0, 6.283), r = Math.sqrt(Math.random()) * radius;
    p3.set(at.x + Math.cos(a) * r, at.y + rnd(0.2, 0.9), at.z + Math.sin(a) * r);
    this.c.set(Math.random() < 0.5 ? '#ffb347' : '#ff7a2a');
    this.spark.spawn(p3, [rnd(-0.7, 0.7), rnd(1.2, 3.2), rnd(-0.7, 0.7)], this.c, 1, rnd(0.025, 0.055), rnd(0.6, 1.5), -0.6, 0.8);
    if (Math.random() > 0.4) return;
    this.c.set('#2b2623');
    p3.y += 0.8;
    this.smoke.spawn(p3, [rnd(-0.3, 0.3), rnd(1, 1.9), rnd(-0.3, 0.3)], this.c, 0.24, rnd(0.4, 0.8), rnd(1, 2), -0.3, 0.5, 0.7);
  }

  /** A glint on something lying around. */
  glint(at: Vec3): void { this.star(at, 0.4, 0.14, '#ffeecb'); }

  private burst(at: Vec3, size: number, floorAt: (p: Vec3) => number): void {
    const o = { x: at.x, y: at.y + 0.35, z: at.z }, k = Math.max(0.6, Math.min(1.8, size));
    this.flare({ x: at.x, y: at.y + 1.2, z: at.z }, '#ffa45a', 280 * k, 3.4);
    this.star(o, 9 * k, 0.07, '#ffe2b0');
    const floor = floorAt(o);
    if (o.y - floor < 1.6) {
      const s = rnd(3.2, 4.2) * k;
      m4.compose(p3.set(at.x, floor + 0.012, at.z), q.setFromAxisAngle(UP, rnd(0, 6.283)), s3.set(s, 1, s));
      this.scorches.setMatrixAt(this.nScorch, m4); this.nScorch = (this.nScorch + 1) % SCORCHES; this.scorches.instanceMatrix.needsUpdate = true;
      this.ring({ x: at.x, y: floor + 0.12, z: at.z }, 6.5 * k, 0.34, '#8c6a48', true);
    }
    for (let i = 0; i < 26; i++) { const [x, y, z] = ball(), v = rnd(1.5, 8) * k; this.c.set(i % 5 < 2 ? '#fff0b8' : '#ff8a2a'); this.spark.spawn(o, [x * v, y * v + 1, z * v], this.c, 0.85, rnd(0.45, 1.05) * k, rnd(0.14, 0.36), -1, 4, 2.2 * k); }
    for (let i = 0; i < 34; i++) { const [x, y, z] = ball(), v = rnd(6, 21); this.c.set('#ffc46b'); this.spark.spawn(o, [x * v, y * v + 2.5, z * v], this.c, 1, rnd(0.03, 0.065), rnd(0.35, 0.9), 11, 1); }
    for (let i = 0; i < 20; i++) { const [x, y, z] = ball(), v = rnd(1, 5) * k; this.c.set(i % 2 ? '#3a3531' : '#655d55'); this.smoke.spawn(o, [x * v, y * v * 0.8 + 1.2, z * v], this.c, 0.6, rnd(0.6, 1.2) * k, rnd(0.8, 2.1), -0.7, 2, 1.3 * k); }
    // Dirt thrown up in a skirt around it.
    for (let i = 0; i < 16; i++) { const a = rnd(0, 6.283), v = rnd(4, 9) * k; this.c.set('#8d8171'); this.smoke.spawn(at, [Math.cos(a) * v, rnd(0.3, 1.6), Math.sin(a) * v], this.c, 0.42, rnd(0.3, 0.6) * k, rnd(0.5, 1.1), 0, 3.4, 1.6 * k); }
  }

  private flashbang(at: Vec3): void {
    const o = { x: at.x, y: at.y + 0.2, z: at.z };
    this.flare({ x: at.x, y: at.y + 1, z: at.z }, '#eaf3ff', 750, 5.5);
    this.star(o, 15, 0.09, '#ffffff'); this.star(o, 7, 0.17, '#cfe2ff');
    this.ring(o, 5, 0.24, '#9fb4cc', false);
    for (let i = 0; i < 26; i++) { const [x, y, z] = ball(), v = rnd(4, 15); this.c.set(i % 3 ? '#ffffff' : '#bcd6ff'); this.spark.spawn(o, [x * v, y * v + 1, z * v], this.c, 1, rnd(0.03, 0.07), rnd(0.2, 0.6), 7, 1.6); }
    for (let i = 0; i < 12; i++) { const [x, y, z] = ball(), v = rnd(0.6, 2.8); this.c.set('#dfe3e6'); this.smoke.spawn(o, [x * v, y * v * 0.7 + 0.5, z * v], this.c, 0.45, rnd(0.3, 0.7), rnd(0.8, 1.9), -0.5, 2, 0.9); }
  }

  /** An ability or a power being used. */
  private spell(at: Vec3, color: string): void {
    // The point given is the middle of a body, its feet are the ground.
    const floor = at.y - 0.9;
    this.flare({ x: at.x, y: at.y + 0.3, z: at.z }, color, 90, 2.6);
    this.ring({ x: at.x, y: floor + 0.08, z: at.z }, 2.6, 0.5, color, true);
    this.ring(at, 1.5, 0.32, color, false);
    this.c.set(color);
    for (let i = 0; i < 30; i++) {
      const a = (i / 30) * 6.283, r = rnd(0.35, 0.7);
      p3.set(at.x + Math.cos(a) * r, floor + rnd(0.05, 1.5), at.z + Math.sin(a) * r);
      this.spark.spawn(p3, [Math.cos(a) * rnd(0.2, 1.4), rnd(0.8, 3.4), Math.sin(a) * rnd(0.2, 1.4)], this.c, 1, rnd(0.05, 0.12), rnd(0.5, 1.15), -1, 1.5);
    }
    for (let i = 0; i < 7; i++) this.spark.spawn(at, [rnd(-0.6, 0.6), rnd(-0.2, 0.9), rnd(-0.6, 0.6)], this.c, 0.3, rnd(0.8, 1.4), rnd(0.2, 0.42), 0, 2, 1.6);
  }

  private explode(at: Vec3): void {
    this.flare({ x: at.x, y: at.y + 1.6, z: at.z }, '#ff9d4d', 900, 1.6);
    const o = { x: at.x, y: at.y + 0.5, z: at.z };
    for (let i = 0; i < 90; i++) { const [x, y, z] = ball(), k = rnd(3, 15); this.c.set(Math.random() < 0.4 ? '#fff0b8' : '#ff8a2a'); this.spark.spawn(o, [x * k, y * k, z * k], this.c, 0.9, rnd(0.6, 1.7), rnd(0.25, 0.75), -1, 3.6, 2.4); }
    for (let i = 0; i < 80; i++) { const [x, y, z] = ball(), k = rnd(6, 26); this.c.set('#ffc46b'); this.spark.spawn(o, [x * k, y * k + 3, z * k], this.c, 1, rnd(0.04, 0.09), rnd(0.6, 1.6), 9, 0.7); }
    for (let i = 0; i < 80; i++) { const [x, y, z] = ball(), k = rnd(1.5, 9); this.c.set(Math.random() < 0.5 ? '#2a2724' : '#57504a'); this.smoke.spawn(o, [x * k, y * k * 0.7 + 1, z * k], this.c, 0.62, rnd(0.9, 2.2), rnd(1.6, 4.2), -0.8, 1.7, 1.1); }
  }

  update(dt: number, camera: Object3D, scale: number): void {
    this.smoke.update(dt, scale); this.spark.update(dt, scale);
    // Tracers fly: a short streak racing along the bullet's path.
    this.trace.forEach((t, i) => {
      if (t.t > 1) { this.tracers.setMatrixAt(i, HIDDEN); return; }
      // The front stops at the impact while the back keeps going, so the streak shrinks into it.
      const flown = t.t * 260, head = Math.min(t.len, flown), tail = Math.max(0, flown - 7);
      if (tail >= t.len) { t.t = 1e9; this.tracers.setMatrixAt(i, HIDDEN); return; }
      t.t += dt;
      m4.compose(p3.copy(t.from).addScaledVector(t.dir, tail), q.setFromUnitVectors(Z, t.dir), s3.set(1, 1, Math.max(0.01, head - tail)));
      this.tracers.setMatrixAt(i, m4);
    });
    this.tracers.instanceMatrix.needsUpdate = true;

    this.shells.forEach((s, i) => {
      if (s.life <= 0) { this.casings.setMatrixAt(i, HIDDEN); return; }
      s.life -= dt;
      s.v.y -= 12 * dt; s.p.addScaledVector(s.v, dt);
      if (s.p.y < s.floor) { s.p.y = s.floor; if (Math.abs(s.v.y) < 0.7) { s.v.set(0, 0, 0); s.w.set(0, 0, 0); s.r.x = 0; s.r.z = 0; } else { s.v.multiplyScalar(0.42); s.v.y = Math.abs(s.v.y); s.w.multiplyScalar(0.5); } }
      s.r.addScaledVector(s.w, dt);
      dummy.position.copy(s.p); dummy.rotation.set(s.r.x, s.r.y, s.r.z); dummy.scale.setScalar(s.scale); dummy.updateMatrix();
      this.casings.setMatrixAt(i, dummy.matrix);
    });
    this.casings.instanceMatrix.needsUpdate = true;

    for (const f of this.flashes) { if (!f.mesh.visible) continue; f.t += dt; if (f.t > f.life) f.mesh.visible = false; else f.mesh.quaternion.copy(camera.quaternion); }
    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.t += dt;
      const k = r.t / r.life;
      if (k >= 1) { r.mesh.visible = false; continue; }
      r.mesh.scale.setScalar(Math.max(0.01, r.size * (1 - (1 - k) ** 2.4))); r.mesh.material.opacity = (1 - k) ** 1.4;
      if (!r.flat) r.mesh.quaternion.copy(camera.quaternion);
    }
    this.lightT = Math.max(0, this.lightT - dt * 18); this.light.intensity = this.lightT * 22;
    this.blastT = Math.max(0, this.blastT - dt * this.blastFade); this.blast.intensity = this.blastT * this.blastT * this.blastPower;
  }
}
const dummy = new Object3D();
