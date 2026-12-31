import {
  BufferGeometry, CapsuleGeometry, Color, CylinderGeometry, ExtrudeGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial,
  Path, Shape, SphereGeometry, type Material, type Texture,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Shared materials for hand-built models. Colour comes from vertices, so one draw call covers many parts. */
export const KIT_MATERIALS = {
  metal: new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.45 }),
  poly: new MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.05 }),
  cloth: new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }),
  glow: new MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0, emissive: new Color('#ffffff'), emissiveIntensity: 0 }),
} satisfies Record<string, Material>;
export type KitMat = keyof typeof KIT_MATERIALS;

/** Materials that reflect the current map's sky, and how strongly. */
const reflective = new Map<MeshStandardMaterial, number>([[KIT_MATERIALS.metal, 0.75], [KIT_MATERIALS.poly, 0.3]]);
let sky: Texture | null = null;
const reflect = (m: MeshStandardMaterial, k: number): void => { m.envMap = sky; m.envMapIntensity = k; m.needsUpdate = true; };
export function setSkyReflection(texture: Texture | null): void { sky = texture; reflective.forEach((k, m) => reflect(m, k)); }
export function addReflective(m: MeshStandardMaterial, k: number): void { reflective.set(m, k); reflect(m, k); }

const tmp = new Color();

/** Tiny modelling kit: add shapes, then `build` merges them into one mesh per material. */
export class Kit {
  private readonly parts = new Map<KitMat, BufferGeometry[]>();

  add(mat: KitMat, geo: BufferGeometry, color: string, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(x, y, z);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    tmp.set(color);
    const n = g.attributes.position!.count, c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { c[i * 3] = tmp.r; c[i * 3 + 1] = tmp.g; c[i * 3 + 2] = tmp.b; }
    g.setAttribute('color', new Float32BufferAttribute(c, 3));
    const list = this.parts.get(mat);
    if (list) list.push(g); else this.parts.set(mat, [g]);
    return this;
  }

  /** Box with softened edges. */
  box(mat: KitMat, color: string, x: number, y: number, z: number, w: number, h: number, d: number, rx = 0, ry = 0, rz = 0): this {
    return this.add(mat, new RoundedBoxGeometry(w, h, d, 1, Math.min(w, h, d) * 0.16), color, x, y, z, rx, ry, rz);
  }

  /** Cylinder along Z (or X/Y), centred on the point. */
  tube(mat: KitMat, color: string, x: number, y: number, z: number, r: number, len: number, axis: 'x' | 'y' | 'z' = 'z', r2 = r, seg = 14): this {
    const g = new CylinderGeometry(r2, r, len, seg);
    return this.add(mat, g, color, x, y, z, axis === 'z' ? -Math.PI / 2 : 0, 0, axis === 'x' ? Math.PI / 2 : 0);
  }

  ball(mat: KitMat, color: string, x: number, y: number, z: number, r: number, sx = 1, sy = 1, sz = 1): this {
    const g = new SphereGeometry(r, 14, 10);
    g.scale(sx, sy, sz);
    return this.add(mat, g, color, x, y, z);
  }

  capsule(mat: KitMat, color: string, x: number, y: number, z: number, r: number, len: number, rx = 0, ry = 0, rz = 0): this {
    return this.add(mat, new CapsuleGeometry(r, len, 3, 9), color, x, y, z, rx, ry, rz);
  }

  /** Hollow tube along Z that can be looked through: sights, muzzles and collars. */
  ring(mat: KitMat, color: string, x: number, y: number, z: number, r: number, hole: number, len: number, seg = 18): this {
    const s = new Shape(), h = new Path();
    s.absarc(0, 0, r, 0, Math.PI * 2); h.absarc(0, 0, hole, 0, Math.PI * 2, true);
    s.holes.push(h);
    const g = new ExtrudeGeometry(s, { depth: len, bevelEnabled: false, curveSegments: seg });
    g.translate(0, 0, -len / 2);
    return this.add(mat, g, color, x, y, z);
  }

  /** Side profile given as [z, y] points, extruded across X and bevelled. */
  profile(mat: KitMat, color: string, points: [number, number][], width: number, x = 0): this {
    const s = new Shape();
    points.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
    s.closePath();
    const bevel = Math.min(0.004, width * 0.18);
    const g = new ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1 });
    g.translate(0, 0, -(width - bevel * 2) / 2);
    return this.add(mat, g, color, x, 0, 0, 0, -Math.PI / 2, 0);
  }

  build(shadow = false): Group {
    const out = new Group();
    for (const [mat, list] of this.parts) {
      const geo = mergeGeometries(list);
      if (!geo) throw new Error(`Could not merge ${mat} parts`);
      const m = new Mesh(geo, KIT_MATERIALS[mat]);
      m.castShadow = shadow;
      out.add(m);
      for (const g of list) g.dispose();
    }
    return out;
  }
}
