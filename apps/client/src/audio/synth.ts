/**
 * Every sound in the game is generated here from oscillators and noise.
 * There are no recordings, so there is nothing to license.
 */
export const RATE = 44100;
const TAU = Math.PI * 2;

type Gen = (t: number, i: number) => number;

/**
 * Waves and decays come from tables. The bank needs tens of millions of each, and Math.sin and Math.exp were most of the
 * time it took. What the straight lines between entries miss is 110 dB down.
 */
const table = (at: (x: number) => number): Float64Array => Float64Array.from({ length: 4097 }, (_, i) => at(i / 4096));
const SINE = table((x) => Math.sin(TAU * x));
const REED = table((x) => Math.tanh(2.4 * Math.sin(TAU * x) + 1.1 * Math.sin(TAU * 2 * x)));
const FALL = table((x) => Math.exp(-16 * x));
function wave(shape: Float64Array, turns: number): number {
  const x = (turns - Math.floor(turns)) * 4096, i = x | 0;
  return shape[i]! + (shape[i + 1]! - shape[i]!) * (x - i);
}
/** Sine of a number of whole turns. */
const sine = (turns: number): number => wave(SINE, turns);
/** Rich, slightly rough tone for horns and drones. Meant to go through a low-pass. */
const reed = (turns: number): number => wave(REED, turns);
/** e to the minus x, for x of zero and up. */
function fall(x: number): number {
  if (x >= 16) return 0;
  const i = (x *= 256) | 0;
  return FALL[i]! + (FALL[i + 1]! - FALL[i]!) * (x - i);
}

function noise(seed: number): () => number {
  let s = seed | 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 2147483648 - 1; };
}

function render(seconds: number, gen: Gen, peak = 0.9): Float32Array<ArrayBuffer> {
  const n = Math.floor(seconds * RATE), out = new Float32Array(n);
  let max = 1e-6;
  for (let i = 0; i < n; i++) { out[i] = gen(i / RATE, i); max = Math.max(max, Math.abs(out[i]!)); }
  const fade = Math.min(n, Math.floor(0.008 * RATE));
  for (let i = 0; i < n; i++) out[i]! *= (peak / max) * (i > n - fade ? (n - i) / fade : 1);
  return out;
}

/** Two-pole filters with per-sample cutoff. The cutoff is capped because this filter blows up near half the sample rate. */
function lowpass(): (x: number, hz: number, q?: number) => number {
  let lo = 0, bd = 0, at = -1, f = 0;
  return (x, hz, q = 0.8) => {
    if (hz !== at) { at = hz; f = 2 * sine(Math.min(0.16, hz / RATE) / 2); }
    lo += f * bd; const hi = x - lo - bd / q; bd += f * hi;
    return lo;
  };
}
function bandpass(): (x: number, hz: number, q?: number) => number {
  let lo = 0, bd = 0, at = -1, f = 0;
  return (x, hz, q = 2) => {
    if (hz !== at) { at = hz; f = 2 * sine(Math.min(0.16, hz / RATE) / 2); }
    lo += f * bd; const hi = x - lo - bd / q; bd += f * hi;
    return bd / q;
  };
}

const env = (t: number, attack: number, decay: number): number => (t < attack ? t / attack : fall((t - attack) / decay));
const drive = (x: number, k: number): number => Math.tanh(x * k);
/** Smooth swell between two moments, zero outside them. */
const hump = (t: number, from: number, to: number): number => (t <= from || t >= to ? 0 : sine((t - from) / (to - from) / 2) ** 2);

/** Sine that keeps its phase while the pitch moves. */
function osc(): (hz: number) => number {
  let turns = 0;
  return (hz) => sine(turns += hz / RATE);
}

/** Struck glass or metal: a sine bent by a second one that dies away sooner. Whole ratios ring clean, others clang. */
function bell(t: number, hz: number, decay: number, ratio = 3, bend = 1.2): number {
  if (t < 0 || t > decay * 8) return 0;
  return sine(hz * t + bend / TAU * fall(t / (decay * 0.35)) * sine(hz * ratio * t)) * env(t, 0.002, decay);
}

/** Random pops for fire, gravel and glass. Call with the pops per second wanted right now. */
function crackle(seed: number, decay: number): (rate: number) => number {
  const n = noise(seed), keep = Math.exp(-1 / (decay * RATE));
  let e = 0;
  return (rate) => {
    const x = n();
    if (x > 1 - 2 * rate / RATE) e = 0.25 + 0.75 * n() ** 2;
    e *= keep;
    return e * n();
  };
}

/** Puts a dry sound in a space whose echo takes about `seconds` to die. */
function room(seconds: number, wet: number, gen: Gen): Gen {
  const combs = [1433, 1601, 1867, 2053, 2251].map((n) => ({ line: new Float32Array(n), at: 0, low: 0, keep: 10 ** (-3 * n / RATE / seconds) }));
  const smear = new Float32Array(347);
  let s = 0;
  return (t, i) => {
    const dry = gen(t, i);
    let sum = 0;
    for (const c of combs) {
      const d = c.line[c.at]!;
      c.low += (d - c.low) * 0.45;
      c.line[c.at] = dry + c.low * c.keep;
      if (++c.at === c.line.length) c.at = 0;
      sum += d;
    }
    // Without this all-pass a click comes back as five separate clicks.
    const d = smear[s]!, v = sum * 0.25 + d * 0.6;
    smear[s] = v;
    if (++s === smear.length) s = 0;
    return dry + (d - 0.6 * v) * wet;
  };
}

/** Lays finished sounds over each other: sound, gain, start in seconds. */
function mix(peak: number, ...layers: [Float32Array, number, number?][]): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.max(...layers.map(([s, , at = 0]) => s.length + Math.floor(at * RATE))));
  for (const [s, gain, at = 0] of layers) { const o = Math.floor(at * RATE); for (let i = 0; i < s.length; i++) out[o + i]! += s[i]! * gain; }
  let max = 1e-6;
  for (const v of out) max = Math.max(max, Math.abs(v));
  for (let i = 0; i < out.length; i++) out[i]! *= peak / max;
  return out;
}

interface GunVoice {
  crack: number; body: number; bodyDecay: number; thump: number; thumpHz: number; tail: number; tailDecay: number; bright: number; drive: number; len: number; seed: number; mech: number;
  /** Seconds the crack and the thump take to fade. */
  snap?: number;
  thumpDecay?: number;
  /** Resonant roar of a big cartridge, and the pitch it settles on. */
  bark?: number;
  barkHz?: number;
  peak?: number;
}

/** Gunshot: supersonic crack, filtered blast, low thump, mechanical click and an outdoor tail. */
function gun(v: GunVoice): Float32Array<ArrayBuffer> {
  const n1 = noise(v.seed), n2 = noise(v.seed * 7 + 3), n3 = noise(v.seed * 13 + 5);
  const f1 = lowpass(), f2 = lowpass(), f3 = bandpass(), f4 = bandpass(), f5 = bandpass(), low = osc();
  return render(v.len, (t) => {
    let shot = 0;
    // After this long only the tail can still be heard, and it is most of the work.
    if (t < 0.62) {
      const crack = n1() * env(t, 0.0004, v.snap ?? 0.006) * v.crack;
      const x = n2(), blast = f1(x, 700 + v.bright * fall(t / 0.03), 0.9) * env(t, 0.0008, v.bodyDecay) * v.body;
      const bark = v.bark ? f5(x, (v.barkHz ?? 420) * (1 + 1.3 * fall(t / 0.05)), 2.2) * env(t, 0.003, 0.075) * v.bark : 0;
      const thump = low(v.thumpHz * (1 + 2.2 * fall(t / 0.018))) * env(t, 0.001, v.thumpDecay ?? 0.07) * v.thump;
      shot = drive(crack + blast + bark + thump, v.drive);
    }
    // Echoes from nearby walls, then a darker wash.
    const slap = t > 0.045 ? f3(n3(), 1100, 1.2) * env(t - 0.045, 0.004, v.tailDecay * 0.4) * v.tail * 1.3 : 0;
    const wash = f2(n3(), 420 + 900 * fall(t / 0.12), 0.7) * env(t, 0.02, v.tailDecay) * v.tail;
    const mech = t > 0.03 && t < 0.1 ? f4(n1(), 3100, 6) * env(t - 0.03, 0.001, 0.012) * v.mech : 0;
    return shot + slap + wash + mech;
  }, v.peak);
}

interface Click { at: number; hz: number; q: number; decay: number; gain: number; ring?: number }

/** A train of short resonant clicks: the raw material of every reload and switch. */
function clicks(len: number, seed: number, list: Click[]): Float32Array<ArrayBuffer> {
  const n = noise(seed);
  const parts = list.map((c) => ({ c, a: bandpass(), b: bandpass() }));
  return render(len, (t) => {
    let y = 0;
    const x = n();
    for (const { c, a, b } of parts) {
      const dt = t - c.at;
      if (dt < 0) continue;
      const e = env(dt, 0.0006, c.decay);
      y += (a(x * e, c.hz, c.q) + b(x * e, c.hz * 1.93, c.q) * 0.5) * c.gain * 4;
      if (c.ring) y += sine(c.ring * dt) * fall(dt / 0.05) * 0.12 * c.gain;
    }
    return y;
  }, 0.7);
}

/** Tonal cue built from short notes. */
function notes(len: number, list: { at: number; hz: number; len: number; gain?: number; shape?: number }[], cutoff = 4200): Float32Array<ArrayBuffer> {
  const f = lowpass();
  return render(len, (t) => {
    let y = 0;
    for (const n of list) {
      const dt = t - n.at;
      if (dt < 0 || dt > n.len * 3) continue;
      const w = sine(n.hz * dt) + (n.shape ?? 0.3) * sine(n.hz * 2.01 * dt) + (n.shape ?? 0.3) * 0.5 * sine(n.hz * 3 * dt);
      y += w * env(dt, 0.004, n.len) * (n.gain ?? 1);
    }
    return f(y, cutoff);
  }, 0.6);
}

function step(seed: number, hz: number, q: number, grit: number, ring = 0): Float32Array<ArrayBuffer> {
  const n = noise(seed), a = bandpass(), b = lowpass(), v = 1 + ((seed * 37) % 13) / 60;
  return render(0.2, (t) => {
    const heel = b(n(), 260 * v) * env(t, 0.002, 0.03) * 2.2;
    const sole = a(n(), hz * v, q) * env(Math.max(0, t - 0.018), 0.004, grit) * (t > 0.018 ? 1.4 : 0);
    const tone = ring ? sine(ring * v * t) * fall(t / 0.045) * 0.3 : 0;
    return heel + sole + tone;
  }, 0.6);
}

const swish = (len: number, from: number, to: number, seed: number): Float32Array<ArrayBuffer> => {
  const n = noise(seed), f = bandpass();
  return render(len, (t) => f(n(), from + (to - from) * (t / len), 1.6) * Math.sin(Math.PI * Math.min(1, t / len)) ** 2, 0.5);
};

/** Something heavy meeting the ground. */
const thud = (len: number, hz: number, decay: number, seed: number): Float32Array<ArrayBuffer> => {
  const n = noise(seed), f = lowpass(), o = osc();
  return render(len, (t) => f(n(), hz * 6) * env(t, 0.002, decay * 0.8) * 2.4 + o(hz * (1 + 0.7 * fall(t / 0.02))) * env(t, 0.002, decay));
};

/** Name → generator. Evaluated once, away from the main thread if possible, by the audio engine. */
export const SOUNDS: Record<string, () => Float32Array<ArrayBuffer>> = {
  fire_rifle: () => gun({ crack: 1.1, body: 1.7, bodyDecay: 0.055, thump: 0.95, thumpHz: 74, tail: 0.3, tailDecay: 0.24, bright: 5200, drive: 1.7, len: 0.85, seed: 11, mech: 1.1 }),
  fire_smg: () => gun({ crack: 0.8, body: 1.4, bodyDecay: 0.035, thump: 0.5, thumpHz: 110, tail: 0.18, tailDecay: 0.15, bright: 6200, drive: 1.5, len: 0.5, seed: 23, mech: 1.7 }),
  fire_sniper: () => gun({ crack: 1.6, body: 2.2, bodyDecay: 0.1, thump: 1.5, thumpHz: 52, tail: 0.55, tailDecay: 0.55, bright: 4300, drive: 2.3, len: 1.9, seed: 31, mech: 0.3 }),
  fire_shotgun: () => gun({ crack: 0.9, body: 2.3, bodyDecay: 0.085, thump: 1.4, thumpHz: 58, tail: 0.4, tailDecay: 0.34, bright: 3000, drive: 2.1, len: 1.2, seed: 43, mech: 0.2 }),
  fire_pistol: () => gun({ crack: 1.0, body: 1.3, bodyDecay: 0.04, thump: 0.6, thumpHz: 96, tail: 0.22, tailDecay: 0.18, bright: 6800, drive: 1.6, len: 0.6, seed: 53, mech: 1.4 }),
  // The suppressor swallows the crack and the echo. What is left is a puff of gas and the action cycling next to it.
  fire_carbine: () => {
    const n = noise(311), m = noise(313), f = lowpass(), g = bandpass(), o = osc();
    const puff = render(0.3, (t) => f(n(), 560 + 1700 * fall(t / 0.014), 0.9) * env(t, 0.0015, 0.024) * 2.4 + o(112 + 90 * fall(t / 0.012)) * env(t, 0.002, 0.02) * 0.6 + g(m(), 2500, 0.8) * env(t, 0.002, 0.014) * 0.5);
    return mix(0.62, [puff, 1], [clicks(0.18, 317, [{ at: 0, hz: 2900, q: 5, decay: 0.008, gain: 0.7 }, { at: 0.036, hz: 1750, q: 5, decay: 0.014, gain: 1 }, { at: 0.05, hz: 3600, q: 8, decay: 0.009, gain: 0.6 }]), 0.5, 0.012]);
  },
  fire_dmr: () => gun({ crack: 3, snap: 0.013, body: 1.1, bodyDecay: 0.03, thump: 0.75, thumpHz: 92, tail: 0.4, tailDecay: 0.3, bright: 8000, drive: 2.2, len: 1.2, seed: 331, mech: 0.5 }),
  fire_lmg: () => mix(0.92,
    [gun({ crack: 0.8, body: 1.2, bodyDecay: 0.06, thump: 1.4, thumpHz: 74, thumpDecay: 0.05, tail: 0.28, tailDecay: 0.2, bright: 1600, drive: 2.2, len: 0.75, seed: 347, mech: 0, bark: 3.5, barkHz: 150 }), 1],
    // Links of the belt knocking against each other and the feed tray.
    [clicks(0.3, 349, [{ at: 0, hz: 2500, q: 7, decay: 0.012, gain: 0.9, ring: 1620 }, { at: 0.021, hz: 3900, q: 10, decay: 0.01, gain: 0.7 }, { at: 0.036, hz: 3100, q: 9, decay: 0.012, gain: 1, ring: 2210 }, { at: 0.058, hz: 4600, q: 11, decay: 0.01, gain: 0.7 }, { at: 0.079, hz: 2800, q: 8, decay: 0.014, gain: 0.8, ring: 1850 }, { at: 0.11, hz: 4100, q: 10, decay: 0.012, gain: 0.45 }]), 0.8, 0.024]),
  fire_autopistol: () => gun({ crack: 1.5, snap: 0.004, body: 0.8, bodyDecay: 0.013, thump: 0.4, thumpHz: 190, thumpDecay: 0.014, tail: 0.1, tailDecay: 0.09, bright: 8000, drive: 1.3, len: 0.32, seed: 353, mech: 2.6, peak: 0.8 }),
  fire_revolver: () => gun({ crack: 1.2, snap: 0.008, body: 1.1, bodyDecay: 0.06, thump: 0.7, thumpHz: 84, tail: 0.75, tailDecay: 0.6, bright: 4200, drive: 2, len: 2, seed: 359, mech: 0, bark: 5.5, peak: 0.82 }),
  knife_swing: () => swish(0.2, 700, 2600, 61),
  knife_heavy: () => swish(0.3, 400, 2200, 67),
  knife_hit: () => {
    const n = noise(71), f = lowpass();
    return render(0.22, (t) => f(n(), 1500 * fall(t / 0.04) + 200) * env(t, 0.001, 0.045) * 2 + sine(90 * t) * env(t, 0.002, 0.05));
  },

  mag_out: () => clicks(0.3, 81, [{ at: 0, hz: 1900, q: 5, decay: 0.012, gain: 0.7 }, { at: 0.07, hz: 900, q: 3, decay: 0.05, gain: 0.6 }]),
  mag_in: () => clicks(0.3, 83, [{ at: 0, hz: 800, q: 3, decay: 0.03, gain: 0.6 }, { at: 0.08, hz: 1500, q: 6, decay: 0.018, gain: 1.1, ring: 640 }]),
  bolt: () => clicks(0.34, 87, [{ at: 0, hz: 2300, q: 5, decay: 0.016, gain: 0.8, ring: 1250 }, { at: 0.13, hz: 1700, q: 5, decay: 0.022, gain: 1.2, ring: 880 }]),
  pump: () => clicks(0.42, 89, [{ at: 0, hz: 1100, q: 3, decay: 0.045, gain: 1, ring: 420 }, { at: 0.19, hz: 1450, q: 4, decay: 0.035, gain: 1.2, ring: 560 }]),
  shell: () => clicks(0.2, 91, [{ at: 0, hz: 1300, q: 5, decay: 0.015, gain: 0.8, ring: 1500 }, { at: 0.06, hz: 900, q: 4, decay: 0.02, gain: 0.9 }]),
  dry: () => clicks(0.12, 93, [{ at: 0, hz: 2600, q: 8, decay: 0.007, gain: 1 }]),
  draw: () => clicks(0.3, 97, [{ at: 0, hz: 700, q: 1.2, decay: 0.06, gain: 0.5 }, { at: 0.12, hz: 1800, q: 5, decay: 0.014, gain: 0.8 }]),
  scope: () => clicks(0.14, 99, [{ at: 0, hz: 1500, q: 6, decay: 0.01, gain: 0.5 }, { at: 0.04, hz: 2400, q: 6, decay: 0.008, gain: 0.4 }]),
  casing: () => clicks(0.3, 101, [{ at: 0, hz: 4600, q: 14, decay: 0.02, gain: 0.5, ring: 4100 }, { at: 0.09, hz: 5200, q: 14, decay: 0.014, gain: 0.35, ring: 4700 }, { at: 0.15, hz: 4900, q: 14, decay: 0.01, gain: 0.2 }]),

  step_concrete0: () => step(103, 1500, 1.4, 0.022), step_concrete1: () => step(107, 1700, 1.4, 0.02), step_concrete2: () => step(109, 1350, 1.4, 0.025),
  step_metal0: () => step(113, 2100, 3, 0.03, 310), step_metal1: () => step(127, 2300, 3, 0.03, 345), step_metal2: () => step(131, 1950, 3, 0.03, 285),
  step_sand0: () => step(137, 3000, 0.7, 0.06), step_sand1: () => step(139, 2700, 0.7, 0.065), step_sand2: () => step(149, 3300, 0.7, 0.055),
  step_wood0: () => step(151, 620, 2.4, 0.03, 165), step_wood1: () => step(157, 700, 2.4, 0.03, 180), step_wood2: () => step(163, 560, 2.4, 0.03, 150),
  land: () => { const n = noise(167), f = lowpass(); return render(0.28, (t) => f(n(), 420) * env(t, 0.003, 0.06) * 3 + sine(62 * t) * env(t, 0.002, 0.06)); },
  // Two quick breaths, the second already calmer. Air going in sounds brighter than air coming out.
  sprint_breath: () => {
    const n = noise(367), a = bandpass(), b = bandpass();
    return render(1.6, (t) => {
      const c = t < 0.78 ? t : t - 0.78, x = n(), inn = hump(c, 0, 0.34), out = c > 0.36 ? env(c - 0.36, 0.06, 0.12) : 0;
      return (a(x, c < 0.35 ? 1650 : 820, 2.6) + b(x, c < 0.35 ? 3300 : 2250, 4) * 0.5) * (inn * 0.6 + out) * (t < 0.78 ? 1 : 0.6);
    }, 0.4);
  },

  hit: () => notes(0.1, [{ at: 0, hz: 1250, len: 0.018 }, { at: 0, hz: 2500, len: 0.01, gain: 0.6 }], 7000),
  hit_head: () => notes(0.32, [{ at: 0, hz: 2050, len: 0.05, shape: 0.7 }, { at: 0.012, hz: 3080, len: 0.07, gain: 0.8 }], 9000),
  kill: () => notes(0.4, [{ at: 0, hz: 880, len: 0.05 }, { at: 0.07, hz: 1320, len: 0.09 }], 6000),
  hurt: () => { const n = noise(173), f = lowpass(); return render(0.2, (t) => f(n(), 900 * fall(t / 0.05) + 150) * env(t, 0.001, 0.05) * 3 + sine(120 * t) * env(t, 0.001, 0.04)); },
  impact: () => { const n = noise(179), f = bandpass(), g = lowpass(); return render(0.18, (t) => f(n(), 2400, 1.2) * env(t, 0.0005, 0.02) * 1.5 + g(n(), 500) * env(t, 0.001, 0.035) * 2); },
  impact_metal: () => clicks(0.3, 181, [{ at: 0, hz: 2700, q: 9, decay: 0.03, gain: 1, ring: 1900 }, { at: 0, hz: 1500, q: 5, decay: 0.015, gain: 0.8 }]),
  whizz: () => { const n = noise(191), f = bandpass(); return render(0.18, (t) => f(n(), 3600 - 11000 * t, 4) * Math.sin(Math.PI * Math.min(1, t / 0.18)) ** 3, 0.6); },

  nade_pin: () => clicks(0.34, 373, [{ at: 0, hz: 3300, q: 6, decay: 0.01, gain: 0.5 }, { at: 0.035, hz: 4300, q: 12, decay: 0.03, gain: 1, ring: 5150 }, { at: 0.14, hz: 2500, q: 7, decay: 0.012, gain: 0.8, ring: 3380 }]),
  nade_throw: () => mix(0.5, [swish(0.34, 260, 1500, 379), 1], [clicks(0.3, 383, [{ at: 0, hz: 3600, q: 12, decay: 0.02, gain: 0.6, ring: 4400 }]), 0.22, 0.09]),
  nade_bounce: () => mix(0.6, [thud(0.14, 170, 0.02, 389), 0.45], [clicks(0.3, 397, [{ at: 0, hz: 1250, q: 5, decay: 0.012, gain: 1.1, ring: 1740 }, { at: 0, hz: 3100, q: 11, decay: 0.022, gain: 0.7, ring: 2890 }, { at: 0.1, hz: 1500, q: 6, decay: 0.008, gain: 0.3 }]), 1]),
  frag: () => {
    const n = noise(401), m = noise(409), f = lowpass(), g = bandpass(), h = lowpass(), o = osc(), dirt = crackle(419, 0.004);
    return render(1.6, (t) => {
      const x = n();
      const bang = t < 1.3 ? drive(x * env(t, 0.0005, 0.014) * 1.3 + o(44 + 110 * fall(t / 0.045)) * env(t, 0.002, 0.17) * 1.7 + f(x, 280 + 6500 * fall(t / 0.05), 0.8) * env(t, 0.001, 0.12) * 2.4, 1.9) : 0;
      return bang + g(dirt(90 + 300 * fall(t / 0.3)), 2300, 1.2) * hump(t, -0.05, 1.3) * fall(t / 0.45) * 3 + h(m(), 520) * env(t, 0.03, 0.26) * 0.5;
    }, 0.95);
  },
  // All edge and no weight, so it is never taken for a frag.
  flashbang: () => {
    const n = noise(421), m = noise(431), f = bandpass(), g = bandpass(), o = osc();
    return render(1, (t) => {
      const bang = t < 0.4 ? drive(n() * env(t, 0.0003, 0.022) * 2 + f(n(), 2600, 0.7) * env(t, 0.0005, 0.05) * 2.4 + o(150 + 200 * fall(t / 0.01)) * env(t, 0.001, 0.03), 2) : 0;
      const clang = bell(t, 3170, 0.09, 1.41) * 0.14 + bell(t, 4420, 0.07, 1.41) * 0.1;
      return bang + clang + (t > 0.05 ? g(m(), 1900, 1.3) * env(t - 0.05, 0.004, 0.17) * 0.55 : 0);
    }, 0.95);
  },
  // Kept faint: a pure tone this high sounds far louder than its level.
  flash_ring: () => {
    const a = osc(), b = osc(), c = osc();
    return render(3, (t) => (a(5650) + b(5683) * 0.7 + c(8120) * 0.25) * Math.min(1, t / 0.03) * (1 - t / 3) ** 1.7, 0.24);
  },
  smoke_pop: () => {
    const n = noise(433), f = bandpass(), g = lowpass();
    const hiss = render(2, (t) => { const x = n(); return (f(x, 2300 + 2600 * fall(t / 0.35), 0.8) + g(x, 420) * 0.8) * env(t, 0.05, 0.5) * (1 + 0.25 * sine(11 * t + 0.32 * sine(3 * t))); });
    return mix(0.65, [thud(0.2, 135, 0.03, 439), 1], [clicks(0.1, 443, [{ at: 0, hz: 1700, q: 3, decay: 0.012, gain: 1 }]), 0.5], [hiss, 0.5, 0.02]);
  },
  fire_ignite: () => {
    const n = noise(449), f = lowpass(), g = bandpass(), o = osc(), pop = crackle(457, 0.003);
    return render(1.3, (t) => {
      const x = n(), whoomph = f(x, 160 + 1700 * hump(t, -0.12, 0.62), 0.9) * env(t, 0.07, 0.26) * 2.4;
      return drive(whoomph + o(44 + 60 * fall(t / 0.1)) * env(t, 0.03, 0.16), 1.2) + g(pop(80), 2600, 1.4) * hump(t, -0.1, 1.3) * 1.5;
    }, 0.8);
  },
  /** Fades in and out over a quarter of a second: started once a second, it burns without a gap. */
  fire_burn: () => {
    const n = noise(461), f = lowpass(), g = bandpass(), h = bandpass(), pop = crackle(463, 0.003), spit = crackle(467, 0.0012);
    return render(1.25, (t) => {
      const x = n(), flame = f(x, 300 + 90 * sine(7 * t + 0.32 * sine(3 * t))) * 1.5 + g(x, 900, 0.8) * 0.22;
      return (flame + h(pop(26) + spit(60) * 0.6, 2500, 1.1) * 3) * Math.sqrt(Math.min(1, t / 0.25, (1.25 - t) / 0.25));
    }, 0.6);
  },

  pickup: () => mix(0.6, [swish(0.16, 500, 1700, 479), 0.3], [clicks(0.32, 487, [{ at: 0.04, hz: 1300, q: 4, decay: 0.016, gain: 0.8, ring: 760 }, { at: 0.11, hz: 2300, q: 6, decay: 0.012, gain: 1.1, ring: 1180 }]), 1]),
  drop_gun: () => mix(0.75, [thud(0.3, 105, 0.03, 491), 0.6], [clicks(0.6, 499, [
    { at: 0, hz: 850, q: 3, decay: 0.028, gain: 1.2, ring: 410 }, { at: 0.012, hz: 2300, q: 8, decay: 0.02, gain: 0.8, ring: 1370 },
    { at: 0.14, hz: 1050, q: 3, decay: 0.022, gain: 0.8, ring: 620 }, { at: 0.155, hz: 2900, q: 9, decay: 0.016, gain: 0.5 }, { at: 0.25, hz: 1250, q: 4, decay: 0.016, gain: 0.4 }, { at: 0.31, hz: 1500, q: 5, decay: 0.012, gain: 0.2 },
  ]), 1]),

  // An engine passes over, a canopy snaps open, two notes say it is something good.
  crate_incoming: () => {
    const n = noise(503), f = lowpass(), g = bandpass(), o = osc();
    return render(2.3, room(0.9, 0.3, (t) => {
      const x = n(), props = (f(x, 260, 1.2) * 1.5 + o(82 - 14 * t) * 0.35) * (0.6 + 0.4 * sine(23 * t)) * hump(t, -0.35, 1.7);
      const canopy = t > 0.42 ? g(x, 380 + 900 * fall((t - 0.42) / 0.05), 1.2) * env(t - 0.42, 0.012, 0.09) * 1.5 : 0;
      return props + canopy + (bell(t - 0.5, 784, 0.22, 2, 0.5) + bell(t - 0.68, 1175, 0.34, 2, 0.5)) * 0.42;
    }), 0.65);
  },
  crate_land: () => {
    const n = noise(509), f = bandpass();
    const dust = render(0.8, (t) => f(n(), 1500 - 700 * t, 0.7) * env(t, 0.03, 0.16));
    return mix(0.88, [thud(0.7, 56, 0.085, 521), 0.8], [dust, 0.3, 0.03], [clicks(0.7, 523, [
      { at: 0, hz: 430, q: 3, decay: 0.05, gain: 1.4, ring: 205 }, { at: 0.02, hz: 1150, q: 4, decay: 0.03, gain: 0.7 }, { at: 0.15, hz: 520, q: 3, decay: 0.035, gain: 0.8, ring: 250 },
      { at: 0.17, hz: 2700, q: 10, decay: 0.02, gain: 0.5, ring: 1930 }, { at: 0.27, hz: 3200, q: 10, decay: 0.016, gain: 0.3 }, { at: 0.35, hz: 2900, q: 10, decay: 0.014, gain: 0.2 },
    ]), 0.9]);
  },
  crate_open: () => {
    const n = noise(541), f = bandpass();
    const prize = render(1.6, room(0.8, 0.35, (t) => {
      let y = 0;
      for (const [i, hz] of [659, 880, 1109, 1319, 1760].entries()) y += bell(t - i * 0.055, hz, 0.12 + i * 0.05, 2, 0.6);
      return y;
    }));
    return mix(0.62, [clicks(0.3, 547, [{ at: 0, hz: 1100, q: 4, decay: 0.022, gain: 1.1, ring: 520 }, { at: 0.075, hz: 1900, q: 6, decay: 0.014, gain: 1, ring: 1040 }]), 1],
      [render(0.5, (t) => f(n(), 4200 - 3000 * t, 0.9) * env(t, 0.02, 0.1)), 0.3, 0.08], [prize, 0.75, 0.14]);
  },

  boost_ready: () => {
    const n = noise(557), f = bandpass(), o = osc();
    return render(1.5, room(0.7, 0.3, (t) => {
      const k = Math.min(1, t / 0.26), rise = t < 0.27 ? (drive(o(170 + 710 * k * k), 1.6) * 0.45 + f(n(), 700 + 4200 * k * k, 2) * 0.7) * k * k : 0;
      return rise + bell(t - 0.26, 880, 0.24, 2) + bell(t - 0.26, 1320, 0.3, 2, 0.6) * 0.8 + bell(t - 0.31, 1760, 0.34, 2, 0.5) * 0.6 + bell(t - 0.26, 110, 0.08, 1, 0.8) * 1.1;
    }), 0.62);
  },
  ability_overdrive: () => {
    const n = noise(563), f = lowpass(), g = bandpass(), a = osc(), b = osc(), whine = osc();
    return render(1.2, (t) => {
      const k = Math.min(1, t / 0.55), hz = 48 + 130 * k * k, open = hump(t, -0.35, 1.25);
      const engine = f(drive(a(hz) + 0.7 * b(hz * 2.02) + 0.2 * n(), 3), 260 + 2800 * open * open, 1.6);
      return (engine * (0.75 + 0.25 * sine((18 + 26 * k) * t)) + whine(700 + 2100 * k) * 0.1 * k + g(n(), 500 + 2600 * k, 1.4) * 0.5 * k) * env(t, 0.02, 9) * Math.min(1, (1.2 - t) / 0.55);
    }, 0.72);
  },
  ability_aegis: () => {
    const f = lowpass(), a = osc(), b = osc(), arc = crackle(569, 0.002), g = bandpass();
    return render(1.5, room(0.7, 0.3, (t) => {
      const drop = 1 + 1.4 * fall(t / 0.07);
      const field = f(drive(a(110 * drop) + b(165.6 * drop), 2.2), 380 + 3600 * fall(t / 0.16), 1.8) * env(t, 0.012, 0.36);
      return field + bell(t - 0.05, 660, 0.4, 1.5, 1.6) * 0.42 + g(arc(420 * fall(t / 0.12)), 3600, 1.2) * 1.6;
    }), 0.65);
  },
  // Digital sweep and three returns. The sonar power is one deep ping instead.
  ability_recon: () => {
    const o = osc(), n = noise(571), f = bandpass();
    return render(1.3, room(0.5, 0.25, (t) => {
      const k = Math.min(1, t / 0.4), hz = 420 * 9 ** k, sweep = t < 0.4 ? (o(hz) * 0.7 + f(n(), hz, 5) * 1.1) * hump(t, -0.12, 0.42) : 0;
      let blips = 0;
      for (const [i, at] of [0.44, 0.56, 0.68].entries()) blips += bell(t - at, [1980, 1980, 2640][i]!, 0.05, 2, 0.7) * 0.8;
      return sweep + blips;
    }), 0.44);
  },
  // A handset opens, somebody says five syllables nobody could write down, it closes with a beep.
  ability_airstrike: () => {
    const n = noise(577), f1 = bandpass(), f2 = bandpass(), hiss = bandpass(), set = bandpass(), beep = osc();
    const said = [[0.16, 0.13, 128, 320, 2150], [0.31, 0.27, 141, 640, 1050], [0.68, 0.15, 134, 360, 2300], [0.86, 0.15, 124, 560, 1750], [1.04, 0.34, 116, 700, 1150]] as const;
    let turns = 0;
    return render(1.8, (t) => {
      const x = n();
      let y = 0;
      for (const [at, len, hz, a, b] of said) {
        const dt = t - at;
        if (dt < -0.05 || dt > len) continue;
        if (dt < 0.012) { y += hiss(x, 2700, 1.5) * hump(dt, -0.05, 0.012) * 0.9; if (dt < 0) continue; }
        turns += hz * (1.06 - 0.16 * dt / len) / RATE;
        const buzz = 1 - 2 * (turns % 1), glide = 1 - 0.15 * dt / len;
        y += (f1(buzz, a * glide, 5) * 1.3 + f2(buzz, b * glide, 7)) * Math.min(1, dt / 0.015, (len - dt) / 0.05);
      }
      const open = t > 0.03 && t < 1.5 ? 0.05 : hump(t, -0.02, 0.05) * 0.9 + hump(t, 1.49, 1.6) * 0.8;
      return drive(set(y * 1.6 + x * open, 1500, 0.8), 3.4) + (t > 1.6 && t < 1.7 ? beep(1480) * Math.min(1, (t - 1.6) / 0.004, (1.7 - t) / 0.004) * 0.45 : 0);
    }, 0.55);
  },
  // Passes overhead at one second: pitch and brightness fall as it goes.
  jet: () => {
    const n = noise(587), f = bandpass(), g = lowpass(), a = osc(), b = osc();
    return render(2.6, (t) => {
      const d = t - 1, pitch = 1 - 0.4 * Math.tanh(d * 4.5), near = 1 / (1 + (d / (d < 0 ? 0.24 : 0.42)) ** 2), x = n();
      const y = f(x, 350 + 1500 * pitch * (0.3 + near), 0.8) * near * 1.5 + g(x, 130 + 240 * near) * Math.min(1, near * 1.6) * 2.4 + (a(2850 * pitch) + b(3790 * pitch) * 0.6) * near * 0.16;
      return drive(y, 1.1) * Math.min(1, t / 0.25, (2.6 - t) / 0.7);
    }, 0.9);
  },
  ability_blink: () => {
    const n = noise(593), f = bandpass(), o = osc(), p = osc();
    return render(0.75, room(0.45, 0.35, (t) => {
      const zap = drive(o(140 + 2700 * fall(t / 0.028)) + 0.5 * p(210 + 4100 * fall(t / 0.028)), 1.8) * env(t, 0.001, 0.06);
      return zap + f(n(), 700 + 5200 * fall(t / 0.05), 1.6) * env(t, 0.004, 0.05) * 1.3 + bell(t - 0.05, 2350, 0.07, 1.41, 2) * 0.22;
    }), 0.62);
  },
  // Backwards on purpose: it swells and is suddenly gone.
  ability_phantom: () => {
    const n = noise(599), f = bandpass(), a = osc(), b = osc(), c = osc();
    return render(1.5, room(0.9, 0.5, (t) => {
      const k = Math.min(1, t / 0.7), fade = k ** 2.2 * (t < 0.7 ? 1 : fall((t - 0.7) / 0.03)), hz = 392 - 96 * k;
      return (f(n(), 3400 - 2700 * k, 2.4) * 2 + a(hz) * 0.3 + b(hz * 1.189) * 0.26 + c(hz * 1.498) * 0.18) * (fade + 0.12 * hump(t, 0, 0.5));
    }), 0.55);
  },
  shield_break: () => {
    const n = noise(601), r = noise(607), f = bandpass(), o = osc();
    const shards = Array.from({ length: 16 }, (_, i) => ({ at: i < 5 ? 0 : (r() + 1) * 0.16, hz: 2600 + (r() + 1) * 2300, len: 0.03 + (r() + 1) * 0.035, gain: 0.35 + 0.15 * r() }));
    return render(1, room(0.4, 0.2, (t) => {
      let y = drive(o(90 + 1500 * fall(t / 0.06)) * env(t, 0.001, 0.09) * 1.2 + f(n(), 5200, 0.8) * env(t, 0.0005, 0.035) * 2, 1.5);
      for (const s of shards) y += bell(t - s.at, s.hz, s.len, 1.41, 1.8) * s.gain;
      return y;
    }), 0.72);
  },

  power_dash: () => {
    const n = noise(613), f = bandpass(), g = lowpass();
    return render(0.42, (t) => { const x = n(); return f(x, 420 + 3400 * fall(t / 0.09), 1.5) * env(t, 0.018, 0.085) * 1.6 + g(x, 240) * env(t, 0.004, 0.05) * 1.6; }, 0.62);
  },
  power_updraft: () => {
    const n = noise(617), f = bandpass(), g = bandpass(), o = osc();
    return render(0.95, (t) => {
      const k = Math.min(1, t / 0.7), x = n(), gust = hump(t, -0.16, 0.95);
      return (f(x, 240 + 1500 * k * k, 2.2) * 1.4 + g(x, 640 + 3300 * k * k, 6) * 0.8) * gust + o(58 + 90 * k) * env(t, 0.012, 0.13) * 0.8;
    }, 0.65);
  },
  power_mend: () => {
    const n = noise(619), f = bandpass();
    return render(1.9, room(1, 0.4, (t) => {
      let y = f(n(), 1500 + 1800 * t, 1.4) * hump(t, 0, 0.9) * 0.16;
      for (const [i, hz] of [523.3, 659.3, 784, 1046.5].entries()) y += bell(t - i * 0.1, hz, 0.34, 2, 0.35) * Math.min(1, Math.max(0, t - i * 0.1) / 0.03) * 0.5;
      return y + (sine(261.6 * t) + sine(392 * t) * 0.6) * hump(t, -0.1, 1.2) * 0.22;
    }), 0.55);
  },
  power_eclipse: () => {
    const n = noise(631), f = lowpass(), g = bandpass(), a = osc(), b = osc();
    return render(1.7, room(1, 0.35, (t) => {
      const sink = fall(t / 0.28), hz = 46 + 120 * sink, x = n();
      return drive(a(hz) + b(hz * 1.06), 1.7) * env(t, 0.03, 0.42) * 0.8 + f(x, 140 + 2400 * sink, 1.4) * env(t, 0.05, 0.3) * 1.3 + g(x, 900 + 2600 * sink, 7) * hump(t, 0, 1) * 0.5;
    }), 0.72);
  },
  power_ember: () => {
    const n = noise(641), f = bandpass(), g = bandpass(), pop = crackle(643, 0.0022);
    return render(0.9, (t) => {
      const x = n(), lick = 0.7 + 0.3 * sine(31 * t + 0.48 * sine(9 * t));
      return f(x, 480 + 2900 * hump(t, -0.2, 0.7), 1.1) * env(t, 0.05, 0.17) * lick * 1.6 + g(pop(60 + 320 * fall(t / 0.2)), 3400, 1.2) * env(t, 0.01, 0.3) * 2.6;
    }, 0.68);
  },
  power_sonar: () => {
    const ping = (t: number): number => (t < 0 ? 0 : (sine(622 * t) + 0.35 * sine(1244 * t) * fall(t / 0.08)) * env(t, 0.006, 0.2));
    return render(2, room(1.3, 0.35, (t) => ping(t) + ping(t - 0.52) * 0.28), 0.6);
  },

  zone_move: () => {
    const f = lowpass(), o = osc();
    return render(1.4, room(0.5, 0.25, (t) => {
      const k = Math.min(1, t / 0.24), slide = f(drive(o(247 + 247 * k * k), 2.5), 700 + 2600 * k, 1.2) * (t < 0.24 ? 0.4 + 0.6 * k : fall((t - 0.24) / 0.05)) * 0.6 * Math.min(1, t / 0.01);
      return slide + bell(t - 0.24, 740, 0.13, 2, 0.8) + bell(t - 0.24, 1109, 0.13, 2, 0.6) * 0.7 + bell(t - 0.42, 740, 0.22, 2, 0.8) * 0.6 + bell(t - 0.42, 1109, 0.22, 2, 0.6) * 0.45;
    }), 0.6);
  },
  // Heard every second while scoring, so it stays small and low.
  zone_tick: () => render(0.16, (t) => bell(t, 587, 0.03, 4, 0.5) + bell(t, 880, 0.018, 2, 0.3) * 0.35, 0.36),

  role_innocent: () => render(1.9, room(1, 0.35, (t) => {
    let y = 0;
    for (const [i, hz] of [784, 987.8, 1174.7, 1568].entries()) y += bell(t - i * 0.1, hz, i === 3 ? 0.42 : 0.24, 2, 0.45) * (1 - i * 0.1);
    return y + sine(392 * t) * hump(t, -0.05, 1) * 0.3;
  }), 0.55),
  // A breath drawn in, a blow, then low notes that lie too close to each other.
  role_impostor: () => {
    const n = noise(647), f = lowpass(), g = bandpass(), o = osc();
    return render(3.2, room(1.6, 0.4, (t) => {
      const dt = t - 0.42, inhale = t < 0.42 ? g(n(), 500 + 2500 * (t / 0.42) ** 2, 1.6) * (t / 0.42) ** 2.5 * 0.9 : 0;
      if (dt < 0) return inhale;
      const drone = f(reed(t * 73.4) * 0.6 + reed(t * 146.8) + reed(t * 155.6) * 0.9 + reed(t * 207.7) * 0.5, 260 + 1500 * hump(dt, -0.5, 1.9), 1.4) * env(dt, 0.06, 0.75) * 0.75;
      const blow = o(40 + 90 * fall(dt / 0.05)) * env(dt, 0.002, 0.22), whine = bell(dt - 0.05, 1108.7, 0.7, 1.41, 1) + bell(dt - 0.05, 1174.7, 0.7, 1.41, 1);
      return drive(blow + drone + whine * 0.2, 1.3);
    }), 0.82);
  },
  role_detective: () => {
    const f = lowpass();
    const drum = thud(0.8, 73, 0.12, 653), horn = render(2.1, room(0.9, 0.3, (t) => {
      const [at, hz, len] = t < 0.24 ? [0, 293.7, 0.15] as const : t < 0.48 ? [0.24, 440, 0.15] as const : [0.48, 587.3, 0.5] as const, dt = t - at;
      const e = Math.min(1, dt / 0.025) * (dt < len ? 1 : fall((dt - len) / 0.07));
      return f((reed(t * hz) + reed(t * hz / 2) * 0.6 + (at > 0.4 ? reed(t * hz * 0.749) * 0.5 : 0)) * e, 500 + 1900 * e * fall(dt / 0.5), 0.9);
    }));
    return mix(0.64, [horn, 1], [drum, 0.5], [drum, 0.75, 0.48]);
  },
  body_found: () => {
    const n = noise(659), f = lowpass(), o = osc();
    return render(1.8, room(0.9, 0.3, (t) => {
      const second = t >= 0.24, dt = second ? t - 0.24 : t, hold = second ? 0.4 : 0.09, bend = second ? 1 - 0.05 * Math.min(1, dt / 0.9) : 1;
      const chord = f(drive(o(116.5 * bend) + reed(dt * 164.8 * bend) + reed(dt * 233.1 * bend) * 0.6, 1.4), 420 + 2600 * fall(dt / 0.12), 1.3) * env(dt, 0.004, hold);
      return chord + n() * env(dt, 0.0006, 0.01) * 0.8 + bell(dt, second ? 932.3 : 1318.5, hold * 0.6, 1.41, 1.2) * 0.5;
    }), 0.72);
  },

  bomb_beep: () => notes(0.2, [{ at: 0, hz: 1860, len: 0.045, shape: 0.5 }], 8000),
  bomb_key: () => notes(0.1, [{ at: 0, hz: 1480, len: 0.022, shape: 0.4 }], 8000),
  bomb_planted: () => notes(1.1, [{ at: 0, hz: 620, len: 0.1 }, { at: 0.16, hz: 620, len: 0.1 }, { at: 0.32, hz: 930, len: 0.24 }], 5200),
  defuse_tick: () => clicks(0.12, 193, [{ at: 0, hz: 2100, q: 7, decay: 0.01, gain: 0.8 }, { at: 0.03, hz: 3300, q: 8, decay: 0.006, gain: 0.5 }]),
  defused: () => notes(1, [{ at: 0, hz: 740, len: 0.08 }, { at: 0.11, hz: 988, len: 0.08 }, { at: 0.22, hz: 1480, len: 0.26 }], 6500),
  explosion: () => {
    const n = noise(197), m = noise(199), f = lowpass(), g = lowpass();
    let ph = 0;
    return render(3.4, (t) => {
      ph += (34 + 70 * fall(t / 0.09)) / RATE;
      const boom = sine(ph) * env(t, 0.003, 0.5) * 1.6;
      const blast = f(n(), 260 + 5200 * fall(t / 0.09), 0.7) * env(t, 0.002, 0.42) * 2.6;
      const debris = g(m(), 1500) * env(Math.max(0, t - 0.25), 0.2, 0.7) * (0.35 + 0.65 * Math.abs(Math.sin(t * 41) * Math.sin(t * 17)));
      return drive(boom + blast, 1.5) + debris * 0.7;
    }, 0.98);
  },

  round_start: () => notes(1.3, [{ at: 0, hz: 220, len: 0.22, shape: 0.8 }, { at: 0, hz: 330, len: 0.22, shape: 0.6 }, { at: 0.26, hz: 294, len: 0.36, shape: 0.8 }, { at: 0.26, hz: 440, len: 0.36, shape: 0.6 }], 2600),
  round_live: () => notes(0.7, [{ at: 0, hz: 660, len: 0.16, shape: 0.6 }, { at: 0, hz: 990, len: 0.12, gain: 0.5 }], 4200),
  round_win: () => notes(1.9, [{ at: 0, hz: 392, len: 0.16, shape: 0.6 }, { at: 0.15, hz: 523, len: 0.16, shape: 0.6 }, { at: 0.3, hz: 659, len: 0.18, shape: 0.6 }, { at: 0.48, hz: 784, len: 0.5, shape: 0.5 }, { at: 0.48, hz: 523, len: 0.5, gain: 0.6 }], 3800),
  round_lose: () => notes(1.7, [{ at: 0, hz: 392, len: 0.2, shape: 0.6 }, { at: 0.2, hz: 349, len: 0.2, shape: 0.6 }, { at: 0.42, hz: 262, len: 0.5, shape: 0.6 }, { at: 0.42, hz: 311, len: 0.5, gain: 0.5 }], 2400),
  match_end: () => notes(2.6, [{ at: 0, hz: 262, len: 0.3, shape: 0.7 }, { at: 0, hz: 392, len: 0.3 }, { at: 0.3, hz: 349, len: 0.3, shape: 0.7 }, { at: 0.3, hz: 523, len: 0.3 }, { at: 0.62, hz: 392, len: 0.8, shape: 0.6 }, { at: 0.62, hz: 587, len: 0.8 }, { at: 0.62, hz: 784, len: 0.8, gain: 0.6 }], 3600),
  tick: () => notes(0.09, [{ at: 0, hz: 980, len: 0.018 }], 5200),

  ui_hover: () => notes(0.06, [{ at: 0, hz: 1700, len: 0.009, gain: 0.5 }], 6000),
  ui_click: () => clicks(0.12, 211, [{ at: 0, hz: 1700, q: 5, decay: 0.01, gain: 0.8 }, { at: 0.03, hz: 2700, q: 6, decay: 0.008, gain: 0.5 }]),
  ui_error: () => notes(0.3, [{ at: 0, hz: 233, len: 0.07, shape: 0.8 }, { at: 0.1, hz: 196, len: 0.1, shape: 0.8 }], 2200),

  /** Loops: length chosen so the filters settle before the cross-fade. */
  amb_industrial: () => loop(7, (() => {
    const n = noise(223), a = lowpass(), b = bandpass();
    return (t) => a(n(), 190 + 60 * sine(t / 7)) * 2.4 + b(n(), 760, 8) * 0.16 * (1 + sine(t / 3.5))
      + sine(50 * t) * 0.1 + sine(100 * t) * 0.05;
  })()),
  amb_desert: () => loop(8, (() => {
    const n = noise(227), a = bandpass(), b = lowpass();
    return (t) => a(n(), 420 + 260 * sine(t / 8) + 90 * sine(t / 2), 1.1) * (0.8 + 0.5 * sine(t / 4)) + b(n(), 130) * 1.6;
  })()),
  // Wind funnelled between towers, traffic many streets away, one car passing and, once a loop, a horn.
  amb_downtown: () => loop(11, (() => {
    const n = noise(661), m = noise(673), wind = bandpass(), gap = bandpass(), hum = lowpass(), road = bandpass(), far = lowpass();
    const horn = room(1.4, 0.6, (t) => (t < 0.43 ? (reed(t * 349.2) + reed(t * 415.3)) * Math.min(1, t / 0.05, (0.43 - t) / 0.08) : 0));
    let gust = 0, sway = 0, car = 0;
    return (t, i) => {
      const x = n(), u = m(), at = t % 11;
      // None of these moves fast enough to be worth more than one look every 64 samples.
      if (i % 64 === 0) { gust = sine(t / 11); sway = sine(t * 3 / 11 + 0.16); car = hump(at, 1.9, 6.3); }
      return wind(x, 330 + 120 * gust + 70 * sway, 1.2) * (0.75 + 0.3 * sway) + gap(x, 690 + 90 * sway + 40 * gust, 16) * 0.3 * (1 + gust)
        + hum(u, 135) * 2.1 + road(u, 260 + 260 * car, 1.3) * (0.18 + 0.62 * car) + sine(60 * t) * 0.03 + (at > 7.9 ? far(horn(at - 7.9, i), 620) * 0.09 : 0);
    };
  })()),
};

/** Seamless loop: the overhang is cross-faded into the start. */
function loop(seconds: number, gen: Gen): Float32Array<ArrayBuffer> {
  const x = 1.2, raw = render(seconds + x, gen, 0.5), n = Math.floor(seconds * RATE), m = Math.floor(x * RATE) - 400;
  const out = raw.slice(0, n);
  for (let i = 0; i < m; i++) { const k = i / m; out[i] = raw[i]! * Math.sqrt(k) + raw[n + i]! * Math.sqrt(1 - k); }
  return out;
}
