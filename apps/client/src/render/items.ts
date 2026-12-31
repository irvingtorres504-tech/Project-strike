import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry, ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, Vector3, type Material,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  AIRSTRIKE, clamp, CRATE, isSecondary, PLAYER_COLORS, TICK_RATE,
  type CollisionWorld, type CrateItem, type GunId, type GunItem, type Hotspot, type MapDef, type ZoneSnap,
} from '@strike/shared';
import type { Corpse, NadeView, StrikeView } from '../game/game.ts';
import { CUSTOM_WEAPONS } from './customModels.ts';
import type { Effects } from './effects.ts';
import { beam, CLOCK } from './energy.ts';
import { createNade } from './grenades.ts';
import { Kit } from './kit.ts';
import { createWeapon } from './weapons.ts';

const DOWN = { x: 0, y: -1, z: 0 };
const v = new Vector3(), dummy = new Object3D();

/* ------------------------------------------------------------------ */
/* Guns on the floor                                                   */
/* ------------------------------------------------------------------ */

const MAX_GUNS = 24;
const flat = new Map<GunId, Object3D>();

/** A gun lying on its right side around the origin, in one mesh per material. */
function lying(id: GunId): Object3D {
  let g = flat.get(id);
  if (!g) {
    const { root } = createWeapon(id), by = new Map<Material, BufferGeometry[]>(), body = new Group();
    root.traverse((o) => { if (o instanceof Mesh) { const list = by.get(o.material as Material) ?? []; list.push(o.geometry); by.set(o.material as Material, list); } });
    for (const [m, list] of by) body.add(new Mesh(mergeGeometries(list)!, m));
    g = settle(body);
    flat.set(id, g);
  }
  return g.clone(true);
}

function settle(body: Object3D): Group {
  body.rotation.z = -Math.PI / 2;
  const min = new Vector3(Infinity, Infinity, Infinity), max = min.clone().negate();
  body.updateMatrixWorld(true);
  body.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const p = o.geometry.attributes.position as BufferAttribute;
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); min.min(v); max.max(v); }
  });
  body.position.set(-(min.x + max.x) / 2, 0.004 - min.y, -(min.z + max.z) / 2);
  return new Group().add(body);
}

function haloTexture(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 31);
  r.addColorStop(0, 'rgba(255,255,255,0.85)'); r.addColorStop(0.5, 'rgba(255,255,255,0.32)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

interface Gun { w: GunId; root: Object3D; born: number; glintAt: number }

/* ------------------------------------------------------------------ */
/* Supply crates                                                       */
/* ------------------------------------------------------------------ */

/** The colour of supplies everywhere: on the crate, its beam, the radar and the markers. */
const SUPPLY = '#d3e86a';
const LIT = new MeshBasicMaterial({ color: SUPPLY, toneMapped: false });

/** An armoured case with a glowing seam and a hexagonal seal. */
function crateModel(): Group {
  const SHELL = '#30373c', PLATE = '#c9cdc4', k = new Kit()
    .profile('poly', SHELL, [[-0.34, 0.08], [-0.34, 0.34], [-0.3, 0.39], [0.3, 0.39], [0.34, 0.34], [0.34, 0.08], [0.29, 0.04], [-0.29, 0.04]], 0.94)
    .profile('poly', SHELL, [[-0.34, 0.43], [-0.34, 0.54], [-0.24, 0.63], [0.24, 0.63], [0.34, 0.54], [0.34, 0.43], [0.3, 0.41], [-0.3, 0.41]], 0.94)
    // Pale armour plates, front, back and lid.
    .profile('poly', PLATE, [[-0.36, 0.12], [-0.36, 0.33], [-0.325, 0.36], [-0.325, 0.1]], 0.6).profile('poly', PLATE, [[0.36, 0.12], [0.36, 0.33], [0.325, 0.36], [0.325, 0.1]], 0.6)
    .profile('poly', PLATE, [[-0.2, 0.62], [-0.18, 0.655], [0.18, 0.655], [0.2, 0.62]], 0.6)
    .tube('metal', '#17191b', 0, 0.655, 0, 0.125, 0.02, 'y', 0.115, 6);
  for (const x of [-1, 1]) {
    // Bumpers, skids, latches and side handles.
    k.profile('metal', '#4b5258', [[-0.375, 0.05], [-0.375, 0.56], [-0.26, 0.665], [0.26, 0.665], [0.375, 0.56], [0.375, 0.05], [0.31, 0.0], [-0.31, 0.0]], 0.085, x * 0.4)
      .box('metal', '#17191b', x * 0.2, 0.4, -0.352, 0.085, 0.12, 0.03).box('metal', '#17191b', x * 0.2, 0.4, 0.352, 0.085, 0.12, 0.03)
      .box('metal', '#d9722c', x * 0.2, 0.425, -0.37, 0.05, 0.03, 0.012).box('metal', '#d9722c', x * 0.2, 0.425, 0.37, 0.05, 0.03, 0.012)
      .box('metal', '#17191b', x * 0.462, 0.24, 0, 0.02, 0.13, 0.34).tube('metal', '#7d8388', x * 0.488, 0.27, 0, 0.012, 0.24);
  }
  const g = k.build(true), seam = new Mesh(new CylinderGeometry(0.075, 0.075, 0.012, 6), LIT);
  seam.position.y = 0.668;
  const strip = new Kit().box('glow', '#fff', 0, 0.4, 0, 0.93, 0.022, 0.672).build().children[0] as Mesh;
  strip.material = LIT; strip.castShadow = false;
  const eyes = new Mesh(mergeGeometries([-1, 1].map((s) => new CylinderGeometry(0.05, 0.05, 0.008, 6).rotateX(Math.PI / 2).translate(0, 0.235, s * 0.364)))!, LIT);
  return g.add(seam, strip, eyes);
}

/** Canopy in alternating gores, with its lines meeting at the crate. */
function chute(): Group {
  const canopy = new SphereGeometry(2, 20, 7, 0, Math.PI * 2, 0, 1.12).toNonIndexed(), p = canopy.attributes.position!, col = new Float32Array(p.count * 3), a = new Color('#d8d4c4'), b = new Color('#c9572a');
  for (let i = 0; i < p.count; i += 3) {
    const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3, c = Math.floor(((Math.atan2(z, x) + Math.PI) / (Math.PI * 2)) * 10) % 2 ? a : b;
    for (let j = 0; j < 3; j++) col.set([c.r, c.g, c.b], (i + j) * 3);
  }
  canopy.setAttribute('color', new Float32BufferAttribute(col, 3)); canopy.computeVertexNormals();
  const cloth = new Mesh(canopy, new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.95 })), y = 2 * Math.cos(1.12), r = 2 * Math.sin(1.12), pts: number[] = [];
  cloth.castShadow = true;
  for (let i = 0; i < 10; i++) { const t = (i / 10) * Math.PI * 2; pts.push(Math.cos(t) * r, y, Math.sin(t) * r, Math.sign(Math.cos(t)) * 0.4, -2.6, Math.sign(Math.sin(t)) * 0.28); }
  return new Group().add(cloth, new LineSegments(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(pts, 3)), new LineBasicMaterial({ color: '#2b2c2a' })));
}

/** A target on the ground, with a ring closing in as `near` goes from 0 to 1. A plain one is just the outer ring. */
const target = (color: string, plain = false): ShaderMaterial => new ShaderMaterial({
  transparent: true, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -4,
  uniforms: { time: CLOCK, tint: { value: new Color(color) }, near: { value: 0 }, fade: { value: 1 } },
  vertexShader: 'varying vec2 vP; void main() { vP = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform float time, near, fade; uniform vec3 tint; varying vec2 vP;
    float line(float d, float w) { float s = fwidth(d) + 1e-4; return 1.0 - smoothstep(w, w + s, abs(d)); }
    void main() {
      float r = length(vP), a = atan(vP.y, vP.x) / 6.2831853, spin = fract(a * 4.0 + time * 0.12);
      if (r > 1.0) discard;
      float g = line(r - 0.93, 0.022) * step(0.14, spin);
      ${plain ? '' : 'g += line(r - mix(0.9, 0.18, near), 0.014) * 0.8 + line(r - 0.16, 0.016) + line(min(abs(vP.x), abs(vP.y)), 0.01) * step(0.62, r) * step(r, 0.84);'}
      gl_FragColor = vec4(tint, clamp(g, 0.0, 1.0) * fade + 0.1 * fade * (1.0 - r * 0.6));
      #include <colorspace_fragment>
    }`,
});

interface Crate { root: Group; box: Group; chute: Group; light: Mesh; spot: Mesh<PlaneGeometry, ShaderMaterial>; of: number; down: boolean }

/* ------------------------------------------------------------------ */
/* Airstrike                                                           */
/* ------------------------------------------------------------------ */

const JET_SPEED = 95, JET_HEIGHT = 40, BOMB_FALL = 0.85;

/** Swept, twin-tailed and seen for a second and a half. Nose along -Z. */
function jetModel(): Group {
  const G = '#5a6268', D = '#3a4146', k = new Kit()
    .profile('metal', G, [[-6.4, 0.1], [-4.2, 0.75], [-2.6, 1.15], [0, 0.95], [5.2, 0.75], [5.4, -0.35], [1, -0.65], [-3.6, -0.45]], 1.5)
    .profile('metal', '#1c2a33', [[-4.3, 0.76], [-3.1, 1.42], [-1.7, 1.35], [-1.2, 1.0]], 0.8)
    .box('metal', D, 1.05, -0.05, 0.6, 0.9, 0.95, 5.4).box('metal', D, -1.05, -0.05, 0.6, 0.9, 0.95, 5.4);
  for (const s of [-1, 1]) {
    const wing = new BufferGeometry(), y = 0.12, pts = (h: number): number[][] => [[s * 1.2, h, -2.2], [s * 5.6, h, 2.6], [s * 5.6, h, 3.6], [s * 1.2, h, 3.4]];
    const [a, b, c, d] = pts(y + 0.09) as [number[], number[], number[], number[]], [e, f, g, h] = pts(y - 0.09) as [number[], number[], number[], number[]];
    const quad = (p: number[], q: number[], r: number[], t: number[]): number[] => (s > 0 ? [...p, ...r, ...q, ...p, ...t, ...r] : [...p, ...q, ...r, ...p, ...r, ...t]);
    wing.setAttribute('position', new Float32BufferAttribute([...quad(a, b, c, d), ...quad(h, g, f, e), ...quad(e, f, b, a), ...quad(d, c, g, h), ...quad(b, f, g, c)], 3)); wing.computeVertexNormals();
    k.add('metal', wing, G).box('metal', G, s * 1.3, 1.5, 4.4, 0.14, 1.9, 1.7, -0.35, 0, s * -0.32).box('metal', D, s * 2.2, 0.1, 5, 2, 0.12, 1.1)
      .tube('metal', '#15181a', s * 0.62, 0.1, 5.5, 0.48, 0.5, 'z', 0.55).tube('metal', D, s * 5.6, 0.12, 2.6, 0.14, 2.6);
  }
  const glow = new Mesh(mergeGeometries([-1, 1].map((s) => new CylinderGeometry(0.12, 0.42, 2.2, 12).rotateX(-Math.PI / 2).translate(s * 0.62, 0.1, 6.7)))!, new MeshBasicMaterial({ color: '#ffb066', transparent: true, opacity: 0.75, blending: AdditiveBlending, depthWrite: false, toneMapped: false }));
  return k.build().add(glow);
}

function bombModel(): Group {
  const k = new Kit().capsule('poly', '#4c5440', 0, 0, 0, 0.17, 0.7).tube('poly', '#d5b13c', 0, -0.32, 0, 0.173, 0.06, 'y').tube('metal', '#2b2f33', 0, 0.55, 0, 0.09, 0.3, 'y');
  for (let i = 0; i < 4; i++) k.box('metal', '#2b2f33', Math.cos(i * 1.5708) * 0.13, 0.62, Math.sin(i * 1.5708) * 0.13, i % 2 ? 0.02 : 0.24, 0.26, i % 2 ? 0.24 : 0.02);
  return k.build();
}

interface Strike { of: StrikeView | null; at: number; from: Vector3; dir: Vector3; spots: Vector3[]; root: Group; marks: Mesh<PlaneGeometry, ShaderMaterial>[]; light: Mesh; bombs: Group[]; jet: Group; wakeAt: number }

/* ------------------------------------------------------------------ */
/* Hotspot zone                                                        */
/* ------------------------------------------------------------------ */

const HOLDER: Record<ZoneSnap['holder'], string> = { none: '#e6e1d0', attackers: '#e9b44c', defenders: '#62b1d8', contested: '#ff5b35' };
const WALL = 2.2, EDGE = 0.17;

/** Border and curtain of a zone, following the floor along its edges. `kind` is 0 on the curtain and 1 on the ground. */
function fence(z: Hotspot, rays: CollisionWorld): { geometry: BufferGeometry; floor: number } {
  const x0 = z.x0 + 0.04, x1 = z.x1 - 0.04, z0 = z.z0 + 0.04, z1 = z.z1 - 0.04, top = z.y1 - 0.05, deep = z.y1 - z.y0 + 1;
  const ground = (x: number, y: number): number | null => { const h = rays.raycast({ x, y: top, z: y }, DOWN, deep); return h ? top - h.t : null; };
  const corners: [number, number][] = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], rows: { p: [number, number][]; h: (number | null)[]; nx: number; nz: number }[] = [];
  for (let e = 0; e < 4; e++) {
    const [ax, az] = corners[e]!, [bx, bz] = corners[(e + 1) % 4]!, len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(len / 0.6)), p: [number, number][] = [];
    for (let i = 0; i <= n; i++) p.push([ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n]);
    rows.push({ p, h: p.map(([x, y]) => ground(x, y)), nx: -(bz - az) / len, nz: (bx - ax) / len });
  }
  // The level most of the edge stands on. Whatever sticks out of it is a wall or a crate, and is ignored.
  const all = rows.flatMap((r) => r.h.filter((h): h is number => h !== null)).sort((a, b) => a - b), floor = all[Math.floor(all.length * 0.4)] ?? z.y0;
  const pos: number[] = [], uv: number[] = [], kind: number[] = [], idx: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], u0: number, u1: number, k: number): void => {
    const n = pos.length / 3;
    pos.push(...a, ...b, ...c, ...d); uv.push(u0, 0, u1, 0, u1, 1, u0, 1); kind.push(k, k, k, k); idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  for (const { p, h, nx, nz } of rows) for (let i = 0; i + 1 < p.length; i++) {
    const [ax, az] = p[i]!, [bx, bz] = p[i + 1]!, on = (y: number | null | undefined): number => (y != null && Math.abs(y - floor) <= 0.55 ? y : floor), ay = on(h[i]) + 0.03, by = on(h[i + 1]) + 0.03;
    quad([ax, ay, az], [bx, by, bz], [bx, by + WALL, bz], [ax, ay + WALL, az], i * 0.6, (i + 1) * 0.6, 0);
    // Broader near the corners.
    const w = i < 2 || i > p.length - 4 ? EDGE * 2.1 : EDGE;
    quad([ax, ay, az], [bx, by, bz], [bx + nx * w, by, bz + nz * w], [ax + nx * w, ay, az + nz * w], 0, 1, 1);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(pos, 3)); geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2)); geometry.setAttribute('kind', new Float32BufferAttribute(kind, 1)); geometry.setIndex(idx);
  return { geometry, floor };
}

/** Diamond with a hole, for the marker over a zone. */
function pinTexture(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.translate(64, 64); g.rotate(Math.PI / 4);
  g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 8;
  g.strokeStyle = '#fff'; g.lineWidth = 11; g.lineJoin = 'miter'; g.strokeRect(-32, -32, 64, 64);
  g.fillStyle = '#fff'; g.fillRect(-13, -13, 26, 26);
  return new CanvasTexture(c);
}

/** Round badge with a tick: this body has been identified. */
function foundTexture(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(20,23,25,0.9)'; g.beginPath(); g.arc(64, 64, 54, 0, 7); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 9; g.stroke();
  g.lineWidth = 14; g.lineCap = g.lineJoin = 'round'; g.beginPath(); g.moveTo(40, 66); g.lineTo(57, 83); g.lineTo(90, 47); g.stroke();
  return new CanvasTexture(c);
}

/** What the renderer needs to know about the match to draw everything that is not a player. */
export interface Scenery {
  guns: GunItem[]; crates: CrateItem[]; nades: ReadonlyMap<number, NadeView>; strikes: StrikeView[]; zone: ZoneSnap | null; corpses: Corpse[];
  /** Where the camera is. */
  eye: Vector3;
  def: MapDef; rays: CollisionWorld; tick: number; time: number; dt: number; effects: Effects;
}

/** Guns, crates, grenades, airstrikes, zones and marked bodies, drawn from the lists the game keeps. */
export class Items {
  readonly group = new Group();
  private readonly guns = new Map<number, Gun>();
  private readonly spare = new Map<GunId, Object3D[]>();
  private readonly halos: InstancedMesh;
  private readonly crates: Crate[] = [];
  private readonly nades = new Map<number, { root: Object3D; trailAt: number }>();
  private readonly strikes: Strike[] = [];
  private readonly zone: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly pin: Sprite;
  private zoneOf: Hotspot | null = null;
  private pinY = 0;
  private readonly badges: { icon: Sprite; ring: Mesh<PlaneGeometry, ShaderMaterial> }[] = [];

  constructor() {
    this.halos = new InstancedMesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new MeshBasicMaterial({ map: haloTexture(), color: '#ffe2a6', transparent: true, opacity: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }), MAX_GUNS);
    this.halos.count = 0; this.halos.frustumCulled = false; this.halos.renderOrder = 2;
    this.group.add(this.halos);

    const column = new CylinderGeometry(0.27, 0.27, 1, 20, 1, true).translate(0, 0.5, 0), square = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), lime = beam(SUPPLY, 0.15), red = beam('#ff4a2a', 0.55);
    for (let i = 0; i < CRATE.max + 2; i++) {
      const root = new Group(), box = crateModel(), sail = chute(), light = new Mesh(column, lime), spot = new Mesh(square, target(SUPPLY));
      light.scale.set(1, 46, 1); light.renderOrder = 6; spot.renderOrder = 2; spot.scale.setScalar(CRATE.range * 2);
      root.visible = false;
      root.add(box, sail, light, spot); this.group.add(root);
      this.crates.push({ root, box, chute: sail, light, spot, of: -1, down: false });
    }

    for (let i = 0; i < 3; i++) {
      const root = new Group(), marks = Array.from({ length: AIRSTRIKE.bombs }, () => new Mesh(square, target('#ff4a2a'))), light = new Mesh(column, red), bombs = Array.from({ length: AIRSTRIKE.bombs }, bombModel), jet = jetModel();
      for (const m of marks) { m.renderOrder = 2; m.scale.setScalar(AIRSTRIKE.spacing * 1.05); }
      light.scale.set(0.8, 60, 0.8); light.renderOrder = 6;
      root.visible = false;
      root.add(...marks, light, ...bombs, jet); this.group.add(root);
      this.strikes.push({ of: null, at: 0, from: new Vector3(), dir: new Vector3(), spots: marks.map(() => new Vector3()), root, marks, light, bombs, jet, wakeAt: 0 });
    }

    this.zone = new Mesh(new BufferGeometry(), new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, uniforms: { time: CLOCK, tint: { value: new Color(HOLDER.none) }, power: { value: 1 } },
      vertexShader: 'attribute float kind; varying vec2 vUv; varying float vK; void main() { vUv = uv; vK = kind; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `
        uniform float time, power; uniform vec3 tint; varying vec2 vUv; varying float vK;
        void main() {
          // The curtain is dense at the ground and gone by head height: it marks the edge and hides nobody.
          float up = 1.0 - vUv.y, rise = smoothstep(0.93, 1.0, sin(vUv.y * 9.0 - time * 2.2)) * 0.5, slats = 0.75 + 0.25 * step(0.5, fract(vUv.x * 2.5));
          float a = vK > 0.5 ? 0.92 : (pow(up, 2.6) * 0.44 + pow(up, 2.0) * rise * 0.14) * slats;
          gl_FragColor = vec4(tint, a * power);
          #include <colorspace_fragment>
        }`,
    }));
    this.zone.visible = false; this.zone.renderOrder = 4;
    this.pin = new Sprite(new SpriteMaterial({ map: pinTexture(), transparent: true, depthWrite: false, toneMapped: false, fog: false }));
    this.pin.visible = false; this.pin.renderOrder = 7;
    this.group.add(this.zone, this.pin);

    const tick = foundTexture();
    for (let i = 0; i < 10; i++) {
      const icon = new Sprite(new SpriteMaterial({ map: tick, transparent: true, depthWrite: false, toneMapped: false })), ring = new Mesh(square, target('#ffffff', true));
      ring.renderOrder = 2; ring.scale.setScalar(2.4); icon.renderOrder = 7; icon.scale.setScalar(0.34);
      ring.material.uniforms.fade!.value = 0.75;
      icon.visible = ring.visible = false;
      this.group.add(icon, ring); this.badges.push({ icon, ring });
    }
  }

  clear(): void {
    for (const [id, g] of this.guns) this.putAway(id, g);
    for (const n of this.nades.values()) this.group.remove(n.root);
    this.nades.clear(); this.halos.count = 0;
    for (const c of this.crates) { c.root.visible = false; c.of = -1; }
    for (const s of this.strikes) { s.root.visible = false; s.of = null; }
    for (const b of this.badges) b.icon.visible = b.ring.visible = false;
    this.zone.visible = this.pin.visible = false; this.zoneOf = null;
  }

  update(s: Scenery): void {
    this.updateGuns(s); this.updateCrates(s); this.updateNades(s); this.updateStrikes(s); this.updateZone(s); this.updateBodies(s);
  }

  /* ---------------- Guns ---------------- */

  private putAway(id: number, g: Gun): void {
    this.guns.delete(id); this.group.remove(g.root);
    const list = this.spare.get(g.w);
    if (list) list.push(g.root); else this.spare.set(g.w, [g.root]);
  }

  private updateGuns({ guns, time, effects }: Scenery): void {
    for (const [id, g] of this.guns) if (!guns.some((x) => x.id === id)) this.putAway(id, g);
    let n = 0;
    for (const x of guns.slice(-MAX_GUNS)) {
      let g = this.guns.get(x.id);
      if (!g) {
        // A replacement model arrives later and in pieces, so it is used as it is.
        const root = this.spare.get(x.w)?.pop() ?? (CUSTOM_WEAPONS[x.w] ? settle(createWeapon(x.w).root) : lying(x.w));
        g = { w: x.w, root, born: time, glintAt: time + 0.6 };
        this.guns.set(x.id, g); this.group.add(root);
      }
      // It tumbles down from the hands of whoever let go of it.
      const k = clamp((time - g.born) / 0.32, 0, 1), up = 1 - k * k;
      g.root.position.set(x.x, x.y + up * 0.85, x.z); g.root.rotation.set(up * 0.9, x.yaw + up * 1.3, 0);
      dummy.position.set(x.x, x.y + 0.012, x.z); dummy.rotation.set(0, x.yaw, 0);
      const pulse = k * (0.94 + 0.1 * Math.sin(time * 2.6 + x.id)), long = isSecondary(x.w) ? 0.62 : 1.25;
      dummy.scale.set(0.55 * pulse, 1, long * pulse); dummy.updateMatrix(); this.halos.setMatrixAt(n++, dummy.matrix);
      if (time > g.glintAt) {
        const along = (((x.id * 7 + Math.floor(time)) % 5) / 5 - 0.4) * long * 0.7;
        g.glintAt = time + 1.5 + ((x.id * 13) % 10) / 12;
        effects.glint({ x: x.x + Math.sin(x.yaw) * along, y: x.y + 0.06, z: x.z + Math.cos(x.yaw) * along });
      }
    }
    this.halos.count = n; this.halos.instanceMatrix.needsUpdate = true;
  }

  /* ---------------- Crates ---------------- */

  private updateCrates({ crates, tick, time, effects }: Scenery): void {
    LIT.color.set(SUPPLY).multiplyScalar(0.8 + 0.2 * Math.sin(time * 3));
    this.crates.forEach((c, i) => {
      const x = crates[i];
      c.root.visible = x !== undefined;
      if (!x) { c.of = -1; return; }
      const left = (x.land - tick) / TICK_RATE;
      // `down` keeps the dust for the moment of touching down, not for crates that were already there.
      if (c.of !== x.id) { c.of = x.id; c.down = left <= 0; }
      c.root.position.set(x.x, x.y, x.z);
      const air = clamp(left / CRATE.fallSeconds, 0, 1), since = Math.max(0, -left), swing = Math.min(1, left * 0.6);
      c.box.position.y = air * CRATE.fallHeight; c.box.rotation.set(0, x.id * 1.3, 0);
      if (left > 0) { c.box.rotation.x = Math.sin(time * 1.7) * 0.09 * swing; c.box.rotation.z = Math.cos(time * 1.3) * 0.09 * swing; } else c.box.position.y += Math.exp(-since * 9) * Math.abs(Math.sin(since * 13)) * 0.14;
      // The canopy opens on the way down, then folds and sinks to one side.
      const fold = clamp(since / 1.5, 0, 1), open = clamp((CRATE.fallSeconds - left) / 0.7, 0.15, 1);
      c.chute.visible = fold < 1;
      c.chute.position.set(fold * 1.7, c.box.position.y + 3.15 - fold * fold * 2.9, fold * 0.9);
      c.chute.rotation.set(c.box.rotation.x * 0.7, x.id * 1.3, c.box.rotation.z * 0.7 - fold * 0.7);
      c.chute.scale.set(open * (1 - fold * 0.35), open * (1 - fold * 0.8), open * (1 - fold * 0.35));
      c.chute.children[1]!.visible = fold < 0.12;
      if (fold > 0.75) c.chute.scale.multiplyScalar(Math.max(0.01, (1 - fold) * 4));
      c.spot.visible = left > 0; c.spot.position.y = 0.03;
      c.spot.material.uniforms.near!.value = 1 - air; c.spot.material.uniforms.fade!.value = 0.85;
      if (left <= 0 && !c.down) { c.down = true; effects.dust({ x: x.x, y: x.y + 0.05, z: x.z }, 30, 3.6); }
    });
  }

  /* ---------------- Grenades ---------------- */

  private updateNades({ nades, time, effects }: Scenery): void {
    for (const [id, n] of this.nades) if (!nades.has(id)) { this.nades.delete(id); this.group.remove(n.root); }
    for (const [id, x] of nades) {
      let n = this.nades.get(id);
      if (!n) {
        // Half as large again as in the hand, so it can be made out in the air.
        n = { root: createNade(x.kind), trailAt: 0 }; n.root.scale.setScalar(1.55);
        this.nades.set(id, n); this.group.add(n.root);
      }
      n.root.position.set(x.x, x.y - 0.02, x.z);
      n.root.rotation.set(x.spin * 3.1 + 0.5, id * 1.9, x.spin * 1.7 + 1.2);
      if (time > n.trailAt) { n.trailAt = time + 0.022; effects.trail(x, x.kind); }
    }
  }

  /* ---------------- Airstrike ---------------- */

  private updateStrikes({ strikes, rays, time, effects }: Scenery): void {
    const mid = (AIRSTRIKE.bombs - 1) / 2;
    for (const x of strikes) {
      if (this.strikes.some((s) => s.of === x)) continue;
      const s = this.strikes.find((q) => !q.of);
      if (!s) break;
      s.of = x; s.at = x.at; s.root.visible = true; s.wakeAt = 0;
      s.dir.set(-Math.sin(x.yaw), 0, -Math.cos(x.yaw));
      s.from.set(x.x, x.y, x.z);
      s.light.position.copy(s.from);
      s.spots.forEach((p, i) => {
        p.copy(s.from).addScaledVector(s.dir, (i - mid) * AIRSTRIKE.spacing);
        // Roofs take the bombs, so that is where the marks go.
        const h = rays.raycast({ x: p.x, y: 80, z: p.z }, DOWN, 120);
        if (h) p.y = 80 - h.t;
        s.marks[i]!.position.set(p.x, p.y + 0.04, p.z);
      });
    }
    for (const s of this.strikes) {
      if (!s.of) continue;
      const since = time - s.at;
      if (since > 2.4 || since < -AIRSTRIKE.delay - 1) { s.of = null; s.root.visible = false; continue; }
      const blink = 0.55 + 0.45 * Math.sign(Math.sin(time * (since < -0.8 ? 14 : 30)));
      s.light.visible = since < AIRSTRIKE.every * AIRSTRIKE.bombs;
      s.marks.forEach((m, i) => {
        const left = i * AIRSTRIKE.every - since;
        m.visible = left > 0;
        m.material.uniforms.near!.value = clamp(1 - left / AIRSTRIKE.delay, 0, 1); m.material.uniforms.fade!.value = blink;
        const b = s.bombs[i]!, p = s.spots[i]!;
        b.visible = left > 0 && left < BOMB_FALL;
        if (!b.visible) return;
        // Dropped from the jet: they slant in along its course, nose first.
        b.position.set(p.x - s.dir.x * left * 26, p.y + left * 46, p.z - s.dir.z * left * 26);
        b.quaternion.setFromUnitVectors(UP, v.set(-s.dir.x * 26, 46, -s.dir.z * 26).normalize());
      });
      // Overhead just before the first bomb lands.
      const run = (since + 0.45) * JET_SPEED;
      s.jet.position.set(s.from.x + s.dir.x * run, s.from.y + JET_HEIGHT, s.from.z + s.dir.z * run);
      s.jet.rotation.set(0.04, Math.atan2(-s.dir.x, -s.dir.z), Math.sin(time * 2) * 0.05);
      s.jet.visible = Math.abs(run) < 190;
      if (s.jet.visible && time > s.wakeAt) {
        s.wakeAt = time + 0.02;
        for (const e of [-1, 1]) effects.wake({ x: s.jet.position.x - s.dir.x * 7 + s.dir.z * e * 5.4, y: s.jet.position.y, z: s.jet.position.z - s.dir.z * 7 - s.dir.x * e * 5.4 }, 0.5, 0.9);
      }
    }
  }

  /* ---------------- Hotspot ---------------- */

  private updateZone({ zone, def, rays, time, dt, eye }: Scenery): void {
    const z = zone ? def.hotspots[zone.index] ?? null : null;
    this.zone.visible = this.pin.visible = z !== null;
    if (!z || !zone) { this.zoneOf = null; return; }
    const u = this.zone.material.uniforms, tint = u.tint!.value as Color;
    if (this.zoneOf !== z) {
      this.zoneOf = z;
      this.zone.geometry.dispose();
      const { geometry, floor } = fence(z, rays), x = (z.x0 + z.x1) / 2, y = (z.z0 + z.z1) / 2;
      this.zone.geometry = geometry;
      // Over whatever stands in the middle: a fountain, a statue, a stack of crates.
      this.pinY = floor + 3.4;
      for (let i = 0; i < 10 && rays.overlaps(x - 0.4, this.pinY - 0.6, y - 0.4, x + 0.4, this.pinY + 0.6, y + 0.4); i++) this.pinY += 0.5;
      this.pin.position.set(x, this.pinY, y);
      tint.set(HOLDER[zone.holder]);
    }
    tint.lerp(goal.set(HOLDER[zone.holder]), 1 - Math.exp(-dt * 8));
    const fight = zone.holder === 'contested';
    u.power!.value = fight ? 0.7 + 0.3 * Math.sign(Math.sin(time * 9)) : 0.9 + 0.1 * Math.sin(time * 2);
    // From inside the zone the marker would only get in the way.
    const away = this.pin.position.distanceTo(eye);
    this.pin.material.color.copy(tint); this.pin.material.opacity = (u.power!.value as number) * clamp((away - 4) / 5, 0, 0.9);
    this.pin.position.y = this.pinY + Math.sin(time * 1.8) * 0.08; this.pin.scale.setScalar(0.85);
  }

  /* ---------------- Bodies ---------------- */

  private updateBodies({ corpses, time }: Scenery): void {
    let n = 0;
    for (const k of corpses) {
      const b = k.found ? this.badges[n] : undefined;
      if (!b) continue;
      n++;
      // The feet are where the player stood. The body lies away from the shot, or on its back.
      const len = Math.hypot(k.dx, k.dz), far = 1.05, x = k.x + (len > 0.1 ? k.dx / len : Math.sin(k.yaw)) * far, z = k.z + (len > 0.1 ? k.dz / len : Math.cos(k.yaw)) * far, hex = PLAYER_COLORS[k.owner % PLAYER_COLORS.length]!.hex;
      b.icon.visible = b.ring.visible = true;
      b.icon.position.set(x, k.y + 0.85 + Math.sin(time * 2 + k.id) * 0.04, z); b.icon.material.color.set(hex);
      b.ring.position.set(x, k.y + 0.03, z); (b.ring.material.uniforms.tint!.value as Color).set(hex);
    }
    for (; n < this.badges.length; n++) this.badges[n]!.icon.visible = this.badges[n]!.ring.visible = false;
  }
}
const goal = new Color(), UP = new Vector3(0, 1, 0);
