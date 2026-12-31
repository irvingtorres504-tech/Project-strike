import {
  BackSide, CircleGeometry, Color, DoubleSide, FogExp2, FrontSide, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, PointLight, ShaderMaterial,
  SphereGeometry, Vector3, type PerspectiveCamera,
} from 'three';
import { clamp, TICK_RATE, type CloudItem, type CollisionWorld, type MapDef } from '@strike/shared';
import { cloudDensity, cloudRadius } from '../game/clouds.ts';
import { probe } from './bake.ts';
import { CLOCK, noiseTexture, OUTPUT } from './energy.ts';
import type { Effects } from './effects.ts';

const VOLUMES = 16, FIRES = 6, FLAMES = 46;
/** The drawn cloud is a little larger than the real one, so its ragged edge does not eat into the part that hides. */
const SWELL = 1.12;

const LOOK = {
  smoke: { light: '#b7b9b8', dark: '#7a7d7d', haze: '#9aa0a4', rim: 0, turn: 0.05 },
  eclipse: { light: '#1d1533', dark: '#040308', haze: '#120d20', rim: 1, turn: 0.3 },
} as const;

/**
 * Smoke is a sphere whose fog is added up along each line of sight, so it is just as thick from every angle and on every
 * quality setting. It is cut off at the floor it stands on and at the ceiling above.
 */
const volume = (): ShaderMaterial => new ShaderMaterial({
  transparent: true,
  uniforms: {
    time: CLOCK, noise: { value: noiseTexture() }, center: { value: new Vector3() }, radius: { value: 1 }, floorY: { value: 0 }, roofY: { value: 99 },
    thick: { value: 1 }, light: { value: new Color() }, dark: { value: new Color() }, rim: { value: 0 }, turn: { value: 0 }, inside: { value: 0 }, haze: { value: new Color() }, sun: { value: new Vector3(0, 1, 0) }, shine: { value: new Color() }, ambient: { value: new Color() },
  },
  vertexShader: `
    uniform vec3 center; uniform float radius, floorY, roofY; varying vec3 vW;
    void main() {
      vW = center + position * radius; vW.y = clamp(vW.y, floorY + 0.015, roofY - 0.015);
      gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
    }`,
  fragmentShader: `
    precision highp sampler3D;
    uniform sampler3D noise; uniform vec3 center, light, dark, haze, sun, shine, ambient; uniform float radius, floorY, roofY, thick, rim, turn, inside, time; varying vec3 vW;
    float puff(vec3 p) {
      float a = time * turn; p.xz = mat2(cos(a), sin(a), -sin(a), cos(a)) * p.xz;
      p += center.zxy * 1.7;
      return texture(noise, p * 0.017 + vec3(0.0, -time * 0.004, 0.0)).r * 0.54 + texture(noise, p * 0.041 + vec3(time * 0.006)).r * 0.29 + texture(noise, p * 0.103 - vec3(0.0, time * 0.012, 0.0)).r * 0.17;
    }
    float dens(vec3 p, float q) { return smoothstep(1.0, 0.86, length(p) / radius + (q - 0.5) * 0.34 + 0.03); }
    void main() {
      vec3 o = cameraPosition - center, d = normalize(vW - cameraPosition);
      if (inside > 0.5) {
        // From within, the far side is a plain wall in the colour of the haze that swallows everything nearer.
        gl_FragColor = vec4(haze * (0.97 + 0.06 * puff(o + d * 1.5)), smoothstep(0.0, 0.25, thick));
        #include <colorspace_fragment>
        return;
      }
      float b = dot(o, d), h = b * b - dot(o, o) + radius * radius;
      if (h <= 0.0) discard;
      h = sqrt(h);
      vec2 y = (vec2(floorY, roofY) - cameraPosition.y) / (abs(d.y) < 1e-4 ? 1e-4 : d.y);
      float t0 = max(max(-b - h, min(y.x, y.y)), 0.0), t1 = min(-b + h, max(y.x, y.y));
      if (t1 <= t0) discard;
      float dt = max((t1 - t0) / 18.0, 0.09), t = t0 + dt * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float through = 1.0; vec3 c = vec3(0.0);
      for (int i = 0; i < 18 && t < t1 && through > 0.004; i++, t += dt) {
        vec3 p = o + d * t;
        float q = puff(p), k = dens(p, q);
        if (k <= 0.0) continue;
        float a = 1.0 - exp(-k * dt * 7.0 * thick);
        vec3 n = p / radius;
        // Billows catch the light where the fog thins out towards the sun, and stay dark in the folds between them.
        float relief = clamp(0.62 + (puff(p + sun * 0.45) - q) * 3.4, 0.28, 1.0), up = clamp(n.y * 0.7 + 0.4, 0.0, 1.0), fold = smoothstep(0.64, 0.44, q);
        vec3 body = mix(dark, light, clamp(fold * 0.75 + up * 0.35, 0.0, 1.0));
        vec3 lit = body * (ambient * (0.45 + 0.55 * up) + shine * relief * clamp(dot(n, sun) * 0.6 + 0.5, 0.0, 1.0));
        lit += rim * vec3(0.085, 0.028, 0.23) * smoothstep(0.5, 0.7, q) * (1.4 - up);
        c += through * a * lit; through *= 1.0 - a;
      }
      float a = (1.0 - through) * smoothstep(0.0, 0.25, thick);
      if (a < 0.01) discard;
      gl_FragColor = vec4(c / max(1.0 - through, 1e-3), a);
      ${OUTPUT}
    }`,
});

/** Tongues of fire on a disc of unit radius. Every fire is one draw call of the same tongues, turned differently. */
function tongues(): InstancedBufferGeometry {
  const quad = new PlaneGeometry(1, 1).translate(0, 0.5, 0), g = new InstancedBufferGeometry();
  g.index = quad.index; g.setAttribute('position', quad.attributes.position!); g.setAttribute('uv', quad.attributes.uv!);
  const spot = new Float32Array(FLAMES * 4);
  for (let i = 0; i < FLAMES; i++) {
    const r = Math.sqrt((i + 0.4) / FLAMES) * 0.94, a = i * 2.399963;
    // Taller towards the middle.
    spot.set([Math.cos(a) * r, Math.sin(a) * r, (1.3 - r * 0.6) * (0.75 + ((i * 0.618) % 1) * 0.5), (i * 0.7548) % 1], i * 4);
  }
  g.setAttribute('spot', new InstancedBufferAttribute(spot, 4));
  g.instanceCount = FLAMES;
  return g;
}

const fire = (): { [k: string]: { value: unknown } } => ({ time: CLOCK, noise: { value: noiseTexture() }, center: { value: new Vector3() }, radius: { value: 1 }, heat: { value: 0 }, seed: { value: 0 } });
const flames = (u: ReturnType<typeof fire>): ShaderMaterial => new ShaderMaterial({
  transparent: true, depthWrite: false, premultipliedAlpha: true, uniforms: u,
  vertexShader: `
    attribute vec4 spot; uniform vec3 center; uniform float radius, heat, seed, time; varying vec2 vUv; varying float vS;
    void main() {
      vUv = uv; vS = spot.w + seed;
      float c = cos(seed), s = sin(seed), beat = 0.86 + 0.14 * sin(time * 7.0 + spot.w * 40.0);
      vec3 base = center + vec3(spot.x * c - spot.y * s, 0.0, spot.x * s + spot.y * c) * radius * (0.35 + 0.65 * heat);
      vec2 side = normalize(vec2(viewMatrix[0][0], viewMatrix[2][0]));
      float size = spot.z * heat * beat;
      base += vec3(side.x, 0.0, side.y) * position.x * size * 1.5; base.y += position.y * size * 1.55;
      gl_Position = projectionMatrix * viewMatrix * vec4(base, 1.0);
    }`,
  fragmentShader: `
    precision highp sampler3D;
    uniform sampler3D noise; uniform float time, heat; varying vec2 vUv; varying float vS;
    void main() {
      float x = vUv.x * 2.0 - 1.0, y = vUv.y;
      float n = texture(noise, vec3(x * 0.075 + vS * 3.7, y * 0.09 - time * 0.055, vS * 5.3 + time * 0.012)).r * 0.65 + texture(noise, vec3(x * 0.17 - vS, y * 0.2 - time * 0.13, vS * 2.1)).r * 0.35;
      // Ragged tongues: noise rising through a shape that narrows and thins out upwards.
      float f = n * 1.9 - 0.25 - y * 1.2 - x * x * (0.7 + y), a = smoothstep(0.0, 0.3, f) * smoothstep(0.0, 0.1, y);
      if (a < 0.01) discard;
      float core = clamp(f * 1.1, 0.0, 1.0);
      vec3 c = mix(vec3(0.95, 0.12, 0.015), vec3(1.0, 0.47, 0.06), smoothstep(0.05, 0.5, core)); c = mix(c, vec3(1.0, 0.86, 0.42), smoothstep(0.45, 0.95, core));
      gl_FragColor = vec4(c * a * 0.95, a * 0.62) * smoothstep(0.0, 0.2, heat);
      ${OUTPUT}
    }`,
});
/** Charred ground with glowing cracks. Its edge is exactly where the fire stops hurting. */
const embers = (u: ReturnType<typeof fire>): ShaderMaterial => new ShaderMaterial({
  side: DoubleSide, transparent: true, depthWrite: false, premultipliedAlpha: true, polygonOffset: true, polygonOffsetFactor: -4, uniforms: u,
  vertexShader: 'uniform vec3 center; uniform float radius; varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * viewMatrix * vec4(center + vec3(position.x, 0.0, position.y) * radius + vec3(0.0, 0.025, 0.0), 1.0); }',
  fragmentShader: `
    precision highp sampler3D;
    uniform sampler3D noise; uniform float time, heat, seed; varying vec2 vP;
    void main() {
      float r = length(vP), n = texture(noise, vec3(vP * 0.16 + seed, time * 0.02)).r, m = texture(noise, vec3(vP * 0.4 - seed, 0.5 + time * 0.03)).r;
      float body = smoothstep(1.0, 0.8, r + (n - 0.5) * 0.12), glow = smoothstep(0.07, 0.0, abs(n * 0.55 + m * 0.45 - 0.5)) * body, edge = smoothstep(0.07, 0.0, abs(r - 0.94)) * smoothstep(0.3, 0.7, m);
      vec3 c = vec3(1.0, 0.26, 0.03) * (glow * 0.6 + edge * 0.5 + body * 0.05) * heat;
      gl_FragColor = vec4(c, body * 0.78 * smoothstep(0.0, 0.3, heat));
      ${OUTPUT}
    }`,
});

interface Fire { group: Group; u: ReturnType<typeof fire> }
interface Volume { mesh: Mesh<SphereGeometry, ShaderMaterial>; of: number }

/** Smoke, Eclipse and Ember clouds, drawn straight from the server's list. */
export class Clouds {
  readonly group = new Group();
  private readonly volumes: Volume[] = [];
  private readonly fires: Fire[] = [];
  private readonly light = new PointLight('#ff8a3a', 0, 13, 1.5);
  private emberAt = 0;

  constructor() {
    const ball = new SphereGeometry(1, 36, 24), disc = new CircleGeometry(1, 40), many = tongues();
    for (let i = 0; i < VOLUMES; i++) {
      const mesh = new Mesh(ball, volume());
      this.add(mesh, 3); this.volumes.push({ mesh, of: -1 });
    }
    for (let i = 0; i < FIRES; i++) {
      const u = fire(), group = new Group(), f = new Mesh(many, flames(u)), e = new Mesh(disc, embers(u));
      group.visible = false; f.frustumCulled = e.frustumCulled = false; f.renderOrder = 4; e.renderOrder = 1;
      group.add(e, f); this.group.add(group); this.fires.push({ group, u });
    }
    // Always in the scene, dark or not: changing the number of lights rebuilds every shader.
    this.group.add(this.light);
  }

  private add(mesh: Mesh, order: number): void {
    // Placed by its shader, so three.js cannot tell where it is.
    mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = order;
    this.group.add(mesh);
  }

  clear(): void {
    for (const v of this.volumes) { v.mesh.visible = false; v.of = -1; }
    for (const f of this.fires) f.group.visible = false;
    this.light.intensity = 0;
  }

  /** `fog` is the haze of the scene: inside a cloud it closes in, so only what is within reach can be made out. */
  update(items: CloudItem[], tick: number, time: number, camera: PerspectiveCamera, def: MapDef, rays: CollisionWorld, effects: Effects, fog: FogExp2 | null): void {
    let v = 0, f = 0, near = Infinity, deep = 0;
    this.light.intensity = 0;
    if (fog) { fog.density = def.sky.fogDensity; fog.color.set(def.sky.fog); }
    const spit = time >= this.emberAt;
    if (spit) this.emberAt = time + 0.06;
    for (const c of items) {
      if (tick < c.from || tick >= c.until) continue;
      if (c.kind === 'fire') {
        const e = this.fires[f++];
        if (!e) continue;
        const heat = clamp((tick - c.from) / (0.45 * TICK_RATE), 0, 1) * cloudDensity(c, tick), at = e.u.center!.value as Vector3;
        at.set(c.x, c.y, c.z); e.u.radius!.value = c.r; e.u.heat!.value = heat; e.u.seed!.value = c.id * 1.7;
        e.group.visible = true;
        const d = at.distanceToSquared(camera.position);
        if (d < near) {
          near = d; this.light.position.set(c.x, c.y + 1.1, c.z);
          this.light.intensity = heat * (15 + Math.sin(time * 13) * 2.2 + Math.sin(time * 31 + 2) * 1.6);
        }
        if (spit && heat > 0.5) effects.ember(c, c.r * 0.85);
        continue;
      }
      const m = this.volumes[v++];
      if (!m) continue;
      const r = cloudRadius(c, tick) * SWELL, u = m.mesh.material.uniforms, look = LOOK[c.kind];
      if (m.of !== c.id) this.settle(m, c, def, rays);
      u.radius!.value = r; u.thick!.value = cloudDensity(c, tick) ** 2;
      u.light!.value.set(look.light); u.dark!.value.set(look.dark); u.rim!.value = look.rim; u.turn!.value = look.turn;
      m.mesh.visible = r > 0.05;
      // From outside its near surface hides what is behind. From inside the far one closes the view.
      const p = camera.position, inside = r - Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z);
      const within = inside > -0.12 && p.y > (u.floorY!.value as number) - 0.1 && p.y < (u.roofY!.value as number) + 0.1;
      m.mesh.material.side = within ? BackSide : FrontSide;
      const k = within ? clamp((inside + 0.1) / 0.5, 0, 1) * cloudDensity(c, tick) : 0;
      u.inside!.value = within ? 1 : 0; u.haze!.value.set(look.haze);
      if (fog && k > deep) { deep = k; fog.density = def.sky.fogDensity + k * 0.62; fog.color.set(look.haze); }
    }
    for (; v < VOLUMES; v++) { this.volumes[v]!.mesh.visible = false; this.volumes[v]!.of = -1; }
    for (; f < FIRES; f++) this.fires[f]!.group.visible = false;
  }

  /** What does not change while a cloud stands: where it is, the ceiling above it and the light it catches. */
  private settle(m: Volume, c: CloudItem, def: MapDef, rays: CollisionWorld): void {
    const u = m.mesh.material.uniforms, sky = def.sky, sun = u.sun!.value as Vector3, mid = { x: c.x, y: c.y + 1.2, z: c.z };
    m.of = c.id;
    sun.set(...sky.sun).normalize();
    (u.center!.value as Vector3).set(c.x, c.y, c.z);
    u.floorY!.value = c.y; u.roofY!.value = c.y + 1.2 + (rays.raycast(mid, { x: 0, y: 1, z: 0 }, 20)?.t ?? 20);
    const lit = rays.raycast({ x: c.x, y: Math.min(c.y + 2.5, (u.roofY!.value as number) - 0.1), z: c.z }, sun, 70) ? 0.12 : 1;
    (u.shine!.value as Color).set(sky.sunColor).multiplyScalar(sky.sunIntensity * 0.3 * lit);
    // Smoke is grey: it takes little of the blue of the sky.
    (u.ambient!.value as Color).set(sky.ambient).lerp(new Color('#d2d0cb'), 0.65).multiplyScalar(sky.ambientIntensity * (0.22 + 0.5 * probe(def.id, mid)));
  }
}
