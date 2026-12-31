import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, DynamicDrawUsage, Group, InstancedMesh, Matrix4, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, NormalBlending, Object3D, PlaneGeometry, PointLight, Points, Quaternion, ShaderMaterial, Vector3,
} from 'three';
import type { Vec3 } from '@strike/shared';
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

const TRACERS = 48, HOLES = 160, CASINGS = 40;
const m4 = new Matrix4(), q = new Quaternion(), s3 = new Vector3(), p3 = new Vector3(), d3 = new Vector3(), Z = new Vector3(0, 0, 1);
const HIDDEN = new Matrix4().makeScale(0, 0, 0);
const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

const DUST: Record<string, string> = { sand: '#cbb284', sandstone: '#c7a673', plaster: '#d9c9a6', plasterDark: '#b7a384', brick: '#9c6551', wood: '#94744d', crate: '#a2814f', asphalt: '#5f5f60', canvas: '#a3916d' };

/** Tracers, impacts, blood, casings, flashes and explosions, all from fixed pools. */
export class Effects {
  readonly group = new Group();
  private readonly smoke = new Particles(false);
  private readonly spark = new Particles(true);
  private readonly tracers: InstancedMesh;
  private readonly trace = Array.from({ length: TRACERS }, () => ({ from: new Vector3(), dir: new Vector3(), len: 0, t: 1e9 }));
  private readonly holes: InstancedMesh;
  private readonly casings: InstancedMesh;
  private readonly shells = Array.from({ length: CASINGS }, () => ({ p: new Vector3(), v: new Vector3(), r: new Vector3(), w: new Vector3(), life: 0, floor: 0, scale: 1 }));
  private readonly flashes: { mesh: Mesh; t: number }[] = [];
  private readonly light = new PointLight('#ffb765', 0, 14, 1.8);
  private readonly blast = new PointLight('#ff9d4d', 0, 60, 1.4);
  private nTrace = 0; private nHole = 0; private nShell = 0; private nFlash = 0;
  private lightT = 0; private blastT = 0;
  private readonly c = new Color();

  constructor() {
    const box = new BoxGeometry(0.014, 0.014, 1); box.translate(0, 0, 0.5);
    this.tracers = new InstancedMesh(box, new MeshBasicMaterial({ color: '#ffd79a', transparent: true, opacity: 0.75, blending: AdditiveBlending, depthWrite: false, toneMapped: false }), TRACERS);
    this.holes = new InstancedMesh(new PlaneGeometry(0.11, 0.11), new MeshStandardMaterial({ map: holeTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 1 }), HOLES);
    this.casings = new InstancedMesh(new BoxGeometry(0.008, 0.008, 0.026), new MeshStandardMaterial({ color: '#c89b46', roughness: 0.35, metalness: 0.7 }), CASINGS);
    for (const [m, n] of [[this.tracers, TRACERS], [this.holes, HOLES], [this.casings, CASINGS]] as const) { for (let i = 0; i < n; i++) m.setMatrixAt(i, HIDDEN); m.frustumCulled = false; this.group.add(m); }
    this.holes.renderOrder = 2;
    const fm = new MeshBasicMaterial({ map: flashTexture(), blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false });
    for (let i = 0; i < 8; i++) { const mesh = new Mesh(new PlaneGeometry(0.5, 0.5), fm); mesh.visible = false; this.group.add(mesh); this.flashes.push({ mesh, t: 9 }); }
    this.group.add(this.smoke.points, this.spark.points, this.light, this.blast);
  }

  clear(): void {
    for (const [m, n] of [[this.holes, HOLES], [this.casings, CASINGS]] as const) { for (let i = 0; i < n; i++) m.setMatrixAt(i, HIDDEN); m.instanceMatrix.needsUpdate = true; }
    for (const s of this.shells) s.life = 0;
    for (const t of this.trace) t.t = 1e9;
    for (const f of this.flashes) { f.mesh.visible = false; f.t = 9; }
    this.smoke.clear(); this.spark.clear();
    this.lightT = this.blastT = 0;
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
        this.light.position.copy(p3); this.lightT = 1;
        if (f.at) {
          const e = this.flashes[this.nFlash]!; this.nFlash = (this.nFlash + 1) % this.flashes.length;
          e.mesh.position.copy(p3); e.t = 0; e.mesh.visible = true; e.mesh.scale.setScalar(rnd(0.8, 1.4) * (f.weapon === 'sniper' || f.weapon === 'shotgun' ? 1.7 : 1));
        }
        this.c.set('#a7a39c');
        this.smoke.spawn(p3, [rnd(-0.2, 0.2), rnd(0.2, 0.5), rnd(-0.2, 0.2)], this.c, 0.1, 0.12, 0.6, -0.3, 2, 0.5);
        break;
      }
      case 'casing': {
        const s = this.shells[this.nShell]!; this.nShell = (this.nShell + 1) % CASINGS;
        const rx = Math.cos(f.yaw), rz = -Math.sin(f.yaw);
        s.p.set(f.at.x, f.at.y, f.at.z); s.v.set(rx * rnd(1.4, 2.4), rnd(1.6, 2.6), rz * rnd(1.4, 2.4)); s.r.set(rnd(0, 6), rnd(0, 6), 0); s.w.set(rnd(-20, 20), rnd(-20, 20), rnd(-20, 20));
        s.life = 5; s.floor = floorAt(f.at) + 0.006; s.scale = f.weapon === 'pistol' || f.weapon === 'smg' ? 0.8 : f.weapon === 'shotgun' ? 1.9 : f.weapon === 'sniper' ? 1.6 : 1;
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
      case 'dust':
        this.c.set('#a39a88');
        for (let i = 0; i < 8; i++) this.smoke.spawn(f.at, [rnd(-1.2, 1.2), rnd(0.1, 0.4), rnd(-1.2, 1.2)], this.c, 0.2, 0.14, rnd(0.4, 0.8), 0, 3, 0.5);
        break;
      case 'explosion': this.explode(f.at); break;
    }
  }

  private explode(at: Vec3): void {
    this.blast.position.set(at.x, at.y + 1.6, at.z); this.blastT = 1;
    const o = { x: at.x, y: at.y + 0.5, z: at.z };
    const ball = (): [number, number, number] => { const a = rnd(0, 6.283), u = rnd(-0.15, 1), r = Math.sqrt(1 - Math.min(1, u * u)); return [Math.cos(a) * r, u, Math.sin(a) * r]; };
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

    for (const f of this.flashes) { if (!f.mesh.visible) continue; f.t += dt; if (f.t > 0.05) f.mesh.visible = false; else f.mesh.quaternion.copy(camera.quaternion); }
    this.lightT = Math.max(0, this.lightT - dt * 18); this.light.intensity = this.lightT * 22;
    this.blastT = Math.max(0, this.blastT - dt * 1.6); this.blast.intensity = this.blastT * this.blastT * 900;
  }
}
const dummy = new Object3D();
