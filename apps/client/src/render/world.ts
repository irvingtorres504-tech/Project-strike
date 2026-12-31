import {
  BackSide, BufferGeometry, Color, DataTexture, DoubleSide, Float32BufferAttribute, Group, LinearFilter, LinearMipmapLinearFilter, Mesh,
  MeshStandardMaterial, RepeatWrapping, RGBAFormat, ShaderMaterial, SphereGeometry, SRGBColorSpace, Vector3,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { loadMap, type MapDef, type MapId, type Mat } from '@strike/shared';
import { app, setApp } from '../state/app.ts';
import { settings } from '../state/settings.ts';
import { Bucket, MeshBuilder, type BucketId } from './meshBuilder.ts';
import { pool } from './pool.ts';
import { buildGeometry } from './props.ts';
import { SignAtlas } from './signs.ts';
import { TEX } from './texgen.ts';

export interface World { id: MapId; def: MapDef; group: Group }

/** Replace the scene's flat ambient light with the baked per-vertex value. */
function useBaked(m: MeshStandardMaterial): MeshStandardMaterial {
  m.onBeforeCompile = (s: WebGLProgramParametersWithUniforms) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 baked;\nvarying vec3 vBaked;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBaked = baked;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBaked;')
      .replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\nirradiance = vBaked;');
  };
  m.customProgramCacheKey = () => 'baked';
  return m;
}

const materials = new Map<Mat, Promise<MeshStandardMaterial>>();

function material(mat: Mat): Promise<MeshStandardMaterial> {
  let p = materials.get(mat);
  if (!p) {
    const spec = TEX[mat];
    const flat = mat === 'glow' || mat === 'glass';
    const size = flat ? 32 : settings().quality === 'low' ? 256 : 512;
    p = pool.run<{ albedo: Uint8Array<ArrayBuffer>; normal: Uint8Array<ArrayBuffer> }>({ kind: 'texture', mat, size }).then((t) => {
      const make = (data: Uint8Array<ArrayBuffer>, color: boolean): DataTexture => {
        const x = new DataTexture(data, size, size, RGBAFormat);
        x.wrapS = x.wrapT = RepeatWrapping;
        x.magFilter = LinearFilter; x.minFilter = LinearMipmapLinearFilter; x.generateMipmaps = true;
        x.anisotropy = 8;
        if (color) x.colorSpace = SRGBColorSpace;
        x.needsUpdate = true;
        return x;
      };
      const m = new MeshStandardMaterial({
        map: make(t.albedo, true), normalMap: flat ? null : make(t.normal, false), roughness: spec.rough, metalness: spec.metal * 0.5,
        // Hidden faces are culled from the mesh, so both sides must cast or sunlight slips through seams.
        shadowSide: DoubleSide,
      });
      if (mat === 'glow') { m.emissive = new Color('#ffdca3'); m.emissiveIntensity = 2.6; }
      return useBaked(m);
    });
    materials.set(mat, p);
    p.catch(() => materials.delete(mat)); // So the next attempt starts clean.
  }
  return p;
}

const yieldFrame = (): Promise<void> => new Promise((r) => setTimeout(r));

function toGeometry(b: Bucket, light: Float32Array): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(b.pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(b.nor, 3));
  g.setAttribute('uv', new Float32BufferAttribute(b.uv, 2));
  g.setAttribute('baked', new Float32BufferAttribute(light, 3));
  g.setIndex(b.idx);
  g.computeBoundingSphere();
  return g;
}

/** How much of the sky is covered. */
const CLOUDS: Record<MapId, number> = { industrial: 0.85, desert: 0.35, downtown: 0.28 };

function buildSky(def: MapDef): Mesh {
  const s = def.sky, sun = new Vector3(...s.sun).normalize();
  const mat = new ShaderMaterial({
    side: BackSide, depthWrite: false, fog: false,
    uniforms: {
      zenith: { value: new Color(s.zenith) }, horizon: { value: new Color(s.horizon) }, ground: { value: new Color(s.ground) },
      sunColor: { value: new Color(s.sunColor) }, sun: { value: sun }, clouds: { value: CLOUDS[def.id] },
    },
    vertexShader: 'varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `
      uniform vec3 zenith, horizon, ground, sunColor, sun; uniform float clouds; varying vec3 d;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float a = 0.5, s = 0.0; for(int i=0;i<5;i++){ s += a*n(p); p = p*2.03+17.0; a *= 0.5; } return s; }
      void main(){
        vec3 v = normalize(d); float y = max(v.y, 0.0);
        vec3 c = mix(horizon, zenith, pow(y, 0.52));
        float sd = max(dot(v, sun), 0.0);
        c += sunColor * (pow(sd, 6.0) * 0.16 + pow(sd, 60.0) * 0.35);
        if (v.y > 0.01) {
          vec2 q = v.xz / (v.y + 0.12) * 1.5;
          float k = smoothstep(0.46, 0.82, fbm(q + fbm(q * 0.6))) * clouds * smoothstep(0.01, 0.22, v.y);
          vec3 lit = mix(horizon * 0.72, vec3(1.0, 0.96, 0.9), 0.32 + 0.45 * pow(sd, 3.0));
          c = mix(c, lit, k * 0.72);
        }
        c += sunColor * smoothstep(0.9994, 0.9998, sd) * 6.0;
        c = mix(c, ground, smoothstep(0.0, -0.12, v.y));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new Mesh(new SphereGeometry(10, 32, 20), mat);
  m.frustumCulled = false; m.renderOrder = -10;
  return m;
}

const worlds = new Map<MapId, Promise<World>>();

/** Build a map once; later requests share the result. Progress is published to the app store. */
export function loadWorld(id: MapId): Promise<World> {
  let w = worlds.get(id);
  if (!w) {
    w = build(id);
    // A failed build must not poison later attempts.
    w.catch(() => worlds.delete(id));
    worlds.set(id, w);
  }
  return w;
}

async function build(id: MapId): Promise<World> {
  // A map that finishes loading after the player moved on must not claim to be the current one.
  const wanted = (): boolean => (app().room?.map ?? 'industrial') === id;
  const report = (progress: number, label: string): void => { if (wanted()) setApp({ world: { map: null, progress, label } }); };
  report(0.03, 'Surveying the area');
  await document.fonts.load('700 40px "Saira Condensed"').catch(() => {});
  await yieldFrame();
  const { def } = loadMap(id);
  const mb = new MeshBuilder(), signs = new SignAtlas();
  buildGeometry(def, mb, signs);
  report(0.12, 'Painting surfaces');
  await yieldFrame();

  const entries = [...mb.buckets.entries()];
  const mats = entries.map(([k]) => k).filter((k): k is Mat => k !== 'signs');
  const total = entries.reduce((s, [, b]) => s + b.count, 0);
  let texDone = 0, lightDone = 0;
  let failed = false;
  const progress = (): void => {
    if (failed) return;
    const t = texDone / mats.length, l = lightDone / total;
    report(0.12 + 0.28 * t + 0.55 * l, t < 1 ? 'Painting surfaces' : 'Lighting the scene');
  };

  // Slice the light bake so every worker stays busy and the bar moves.
  const light = new Map<BucketId, Float32Array>(entries.map(([k, b]) => [k, new Float32Array(b.count * 3)]));
  const jobs: Promise<void>[] = mats.map((m) => material(m).then(() => { texDone++; progress(); }));
  const CHUNK = 2500;
  for (const [k, b] of entries) {
    const pts = Float32Array.from(b.points), nor = Float32Array.from(b.nor), prop = Uint8Array.from(b.prop);
    for (let i = 0; i < b.count; i += CHUNK) {
      const e = Math.min(b.count, i + CHUNK);
      const input = { map: id, points: pts.slice(i * 3, e * 3), normals: nor.slice(i * 3, e * 3), inProp: prop.slice(i, e) };
      jobs.push(pool.run<Float32Array>({ kind: 'bake', input }, [input.points.buffer, input.normals.buffer, input.inProp.buffer]).then((r) => {
        light.get(k)!.set(r, i * 3); lightDone += e - i; progress();
      }));
    }
  }
  try { await Promise.all(jobs); } catch (err) {
    failed = true;
    report(0, 'The map could not be loaded. Reload the page');
    throw err;
  }
  report(0.96, 'Final checks');
  await yieldFrame();

  const group = new Group();
  group.add(buildSky(def));
  for (const [k, b] of entries) {
    const mat = k === 'signs'
      ? useBaked(new MeshStandardMaterial({ map: signs.texture(), transparent: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }))
      : await material(k);
    const mesh = new Mesh(toGeometry(b, light.get(k)!), mat);
    mesh.receiveShadow = true;
    mesh.castShadow = k !== 'signs' && k !== 'glow';
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  if (wanted()) setApp({ world: { map: id, progress: 1, label: 'Ready' } });
  return { id, def, group };
}
