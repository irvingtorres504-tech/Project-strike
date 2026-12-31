import { AdditiveBlending, Color, Data3DTexture, DoubleSide, LinearFilter, RedFormat, RepeatWrapping, ShaderMaterial } from 'three';
import { rng } from '@strike/shared';

/** One clock for every animated material, so nothing has to be updated per object. */
export const CLOCK = { value: 0 };

let noise: Data3DTexture | null = null;
/** Tiling 3D noise for smoke and flames. */
export function noiseTexture(): Data3DTexture {
  if (noise) return noise;
  const N = 32, data = new Uint8Array(N * N * N), r = rng(20261231);
  for (let i = 0; i < data.length; i++) data[i] = r() * 255;
  noise = new Data3DTexture(data, N, N, N);
  noise.format = RedFormat;
  noise.wrapS = noise.wrapT = noise.wrapR = RepeatWrapping;
  noise.magFilter = noise.minFilter = LinearFilter;
  noise.unpackAlignment = 1;
  noise.needsUpdate = true;
  return noise;
}

const VERT = `
  varying vec3 vN, vV, vP;
  void main() {
    vP = position; vN = normalize(normalMatrix * normal);
    vec4 p = modelViewMatrix * vec4(position, 1.0); vV = -p.xyz;
    gl_Position = projectionMatrix * p;
  }`;
export const OUTPUT = '#include <tonemapping_fragment>\n#include <colorspace_fragment>';

/** What is left of somebody under Phantom: a thin rim and bands of light that slide over the body. */
const cloak = (gain: number): ShaderMaterial => new ShaderMaterial({
  transparent: true, uniforms: { time: CLOCK, tint: { value: new Color('#a9e6d2') }, gain: { value: gain } },
  vertexShader: VERT,
  fragmentShader: `
    uniform float time, gain; uniform vec3 tint; varying vec3 vN, vV, vP;
    void main() {
      float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
      float wave = sin(vV.y * 26.0 + time * 5.0) * sin(vV.x * 17.0 - time * 3.1);
      gl_FragColor = vec4(tint, (rim * (0.2 + 0.12 * wave) + smoothstep(0.86, 1.0, wave) * 0.05 + 0.012) * gain);
      ${OUTPUT}
    }`,
});
export const CLOAK = cloak(1);
/** The same on our own arms and weapon, which we still need to see. */
export const CLOAK_OWN = cloak(3);

/** Energy bubble around somebody who cannot be hurt or carries an Aegis: bright at the rim, clear in the middle. */
export const SHIELD = new ShaderMaterial({
  transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { time: CLOCK, tint: { value: new Color('#4fb8ff') } },
  vertexShader: VERT,
  fragmentShader: `
    uniform float time; uniform vec3 tint; varying vec3 vN, vV, vP;
    // Distance to the edge of a honeycomb cell.
    float hex(vec2 p) {
      const vec2 s = vec2(1.0, 1.7320508);
      vec2 a = mod(p, s) - s * 0.5, b = mod(p - s * 0.5, s) - s * 0.5, g = abs(dot(a, a) < dot(b, b) ? a : b);
      return 0.5 - max(dot(g, s * 0.5), g.x);
    }
    void main() {
      float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
      vec3 n = normalize(vP);
      float cell = 1.0 - smoothstep(0.02, 0.08, hex(vec2(atan(n.x, n.z) * 3.8197, vP.y * 4.6)));
      float sweep = smoothstep(0.75, 1.0, sin(vP.y * 3.0 - time * 2.4));
      gl_FragColor = vec4(tint * (rim * 0.8 + cell * (0.05 + rim * 0.4 + sweep * 0.14) + 0.02), 1.0);
      ${OUTPUT}
    }`,
});

/** Shows a revealed enemy through anything. Lines instead of transparency, so overlapping limbs never add up. */
export const REVEAL = new ShaderMaterial({
  transparent: true, depthTest: false, depthWrite: false, uniforms: { time: CLOCK, tint: { value: new Color('#ff3d5e') } },
  vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform float time; uniform vec3 tint;
    void main() {
      if (mod(gl_FragCoord.y - floor(time * 14.0), 4.0) >= 3.0) discard;
      gl_FragColor = vec4(tint, 1.0);
      #include <colorspace_fragment>
    }`,
});

/** Column of light that marks a place from afar. The geometry is an open cylinder with `uv.y` running upwards. */
export const beam = (color: string, strength: number): ShaderMaterial => new ShaderMaterial({
  transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
  uniforms: { time: CLOCK, tint: { value: new Color(color) }, strength: { value: strength } },
  vertexShader: 'varying vec2 vUv; varying vec3 vN, vV; void main() { vUv = uv; vN = normalMatrix * normal; vec4 p = modelViewMatrix * vec4(position, 1.0); vV = -p.xyz; gl_Position = projectionMatrix * p; }',
  fragmentShader: `
    uniform float time, strength; uniform vec3 tint; varying vec2 vUv; varying vec3 vN, vV;
    void main() {
      // Soft at the sides, as if the light filled the whole column.
      float a = pow(abs(dot(normalize(vN), normalize(vec3(vV.x, 0.0, vV.z)))), 2.5) * pow(1.0 - vUv.y, 1.6);
      a *= 0.8 + 0.2 * sin(vUv.y * 60.0 - time * 5.0);
      // Faint up close, so it never gets in the way.
      a *= smoothstep(1.5, 9.0, length(vV));
      gl_FragColor = vec4(tint * a * strength, 1.0);
      ${OUTPUT}
    }`,
});
