/**
 * Every sound in the game is generated here from oscillators and noise.
 * There are no recordings, so there is nothing to license.
 */
export const RATE = 44100;
const TAU = Math.PI * 2;

type Gen = (t: number, i: number) => number;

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
  let lo = 0, bd = 0;
  return (x, hz, q = 0.8) => {
    const f = 2 * Math.sin(Math.PI * Math.min(0.16, hz / RATE));
    lo += f * bd; const hi = x - lo - bd / q; bd += f * hi;
    return lo;
  };
}
function bandpass(): (x: number, hz: number, q?: number) => number {
  let lo = 0, bd = 0;
  return (x, hz, q = 2) => {
    const f = 2 * Math.sin(Math.PI * Math.min(0.16, hz / RATE));
    lo += f * bd; const hi = x - lo - bd / q; bd += f * hi;
    return bd / q;
  };
}

const env = (t: number, attack: number, decay: number): number => (t < attack ? t / attack : Math.exp(-(t - attack) / decay));
const drive = (x: number, k: number): number => Math.tanh(x * k);

interface GunVoice { crack: number; body: number; bodyDecay: number; thump: number; thumpHz: number; tail: number; tailDecay: number; bright: number; drive: number; len: number; seed: number; mech: number }

/** Gunshot: supersonic crack, filtered blast, low thump, mechanical click and an outdoor tail. */
function gun(v: GunVoice): Float32Array<ArrayBuffer> {
  const n1 = noise(v.seed), n2 = noise(v.seed * 7 + 3), n3 = noise(v.seed * 13 + 5);
  const f1 = lowpass(), f2 = lowpass(), f3 = bandpass(), f4 = bandpass();
  let phase = 0;
  return render(v.len, (t) => {
    const crack = n1() * env(t, 0.0004, 0.006) * v.crack;
    const blast = f1(n2(), 700 + v.bright * Math.exp(-t / 0.03), 0.9) * env(t, 0.0008, v.bodyDecay) * v.body;
    phase += (v.thumpHz * (1 + 2.2 * Math.exp(-t / 0.018))) / RATE;
    const thump = Math.sin(TAU * phase) * env(t, 0.001, 0.07) * v.thump;
    // Echoes from nearby walls, then a darker wash.
    const slap = t > 0.045 ? f3(n3(), 1100, 1.2) * env(t - 0.045, 0.004, v.tailDecay * 0.4) * v.tail * 1.3 : 0;
    const wash = f2(n3(), 420 + 900 * Math.exp(-t / 0.12), 0.7) * env(t, 0.02, v.tailDecay) * v.tail;
    const mech = t > 0.03 && t < 0.1 ? f4(n1(), 3100, 6) * env(t - 0.03, 0.001, 0.012) * v.mech : 0;
    return drive(crack + blast + thump, v.drive) + slap + wash + mech;
  });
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
      const e = dt >= 0 ? env(dt, 0.0006, c.decay) : 0;
      y += (a(x * e, c.hz, c.q) + b(x * e, c.hz * 1.93, c.q) * 0.5) * c.gain * 4;
      if (c.ring && dt >= 0) y += Math.sin(TAU * c.ring * dt) * Math.exp(-dt / 0.05) * 0.12 * c.gain;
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
      const w = Math.sin(TAU * n.hz * dt) + (n.shape ?? 0.3) * Math.sin(TAU * n.hz * 2.01 * dt) + (n.shape ?? 0.3) * 0.5 * Math.sin(TAU * n.hz * 3 * dt);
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
    const tone = ring ? Math.sin(TAU * ring * v * t) * Math.exp(-t / 0.045) * 0.3 : 0;
    return heel + sole + tone;
  }, 0.6);
}

const swish = (len: number, from: number, to: number, seed: number): Float32Array<ArrayBuffer> => {
  const n = noise(seed), f = bandpass();
  return render(len, (t) => f(n(), from + (to - from) * (t / len), 1.6) * Math.sin(Math.PI * Math.min(1, t / len)) ** 2, 0.5);
};

/** Name → generator. Evaluated once, in idle time, by the audio engine. */
export const SOUNDS: Record<string, () => Float32Array<ArrayBuffer>> = {
  fire_rifle: () => gun({ crack: 1.1, body: 1.7, bodyDecay: 0.055, thump: 0.95, thumpHz: 74, tail: 0.3, tailDecay: 0.24, bright: 5200, drive: 1.7, len: 0.85, seed: 11, mech: 1.1 }),
  fire_smg: () => gun({ crack: 0.8, body: 1.4, bodyDecay: 0.035, thump: 0.5, thumpHz: 110, tail: 0.18, tailDecay: 0.15, bright: 6200, drive: 1.5, len: 0.5, seed: 23, mech: 1.7 }),
  fire_sniper: () => gun({ crack: 1.6, body: 2.2, bodyDecay: 0.1, thump: 1.5, thumpHz: 52, tail: 0.55, tailDecay: 0.55, bright: 4300, drive: 2.3, len: 1.9, seed: 31, mech: 0.3 }),
  fire_shotgun: () => gun({ crack: 0.9, body: 2.3, bodyDecay: 0.085, thump: 1.4, thumpHz: 58, tail: 0.4, tailDecay: 0.34, bright: 3000, drive: 2.1, len: 1.2, seed: 43, mech: 0.2 }),
  fire_pistol: () => gun({ crack: 1.0, body: 1.3, bodyDecay: 0.04, thump: 0.6, thumpHz: 96, tail: 0.22, tailDecay: 0.18, bright: 6800, drive: 1.6, len: 0.6, seed: 53, mech: 1.4 }),
  knife_swing: () => swish(0.2, 700, 2600, 61),
  knife_heavy: () => swish(0.3, 400, 2200, 67),
  knife_hit: () => {
    const n = noise(71), f = lowpass();
    return render(0.22, (t) => f(n(), 1500 * Math.exp(-t / 0.04) + 200) * env(t, 0.001, 0.045) * 2 + Math.sin(TAU * 90 * t) * env(t, 0.002, 0.05));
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
  land: () => { const n = noise(167), f = lowpass(); return render(0.28, (t) => f(n(), 420) * env(t, 0.003, 0.06) * 3 + Math.sin(TAU * 62 * t) * env(t, 0.002, 0.06)); },

  hit: () => notes(0.1, [{ at: 0, hz: 1250, len: 0.018 }, { at: 0, hz: 2500, len: 0.01, gain: 0.6 }], 7000),
  hit_head: () => notes(0.32, [{ at: 0, hz: 2050, len: 0.05, shape: 0.7 }, { at: 0.012, hz: 3080, len: 0.07, gain: 0.8 }], 9000),
  kill: () => notes(0.4, [{ at: 0, hz: 880, len: 0.05 }, { at: 0.07, hz: 1320, len: 0.09 }], 6000),
  hurt: () => { const n = noise(173), f = lowpass(); return render(0.2, (t) => f(n(), 900 * Math.exp(-t / 0.05) + 150) * env(t, 0.001, 0.05) * 3 + Math.sin(TAU * 120 * t) * env(t, 0.001, 0.04)); },
  impact: () => { const n = noise(179), f = bandpass(), g = lowpass(); return render(0.18, (t) => f(n(), 2400, 1.2) * env(t, 0.0005, 0.02) * 1.5 + g(n(), 500) * env(t, 0.001, 0.035) * 2); },
  impact_metal: () => clicks(0.3, 181, [{ at: 0, hz: 2700, q: 9, decay: 0.03, gain: 1, ring: 1900 }, { at: 0, hz: 1500, q: 5, decay: 0.015, gain: 0.8 }]),
  whizz: () => { const n = noise(191), f = bandpass(); return render(0.18, (t) => f(n(), 3600 - 11000 * t, 4) * Math.sin(Math.PI * Math.min(1, t / 0.18)) ** 3, 0.6); },

  bomb_beep: () => notes(0.2, [{ at: 0, hz: 1860, len: 0.045, shape: 0.5 }], 8000),
  bomb_key: () => notes(0.1, [{ at: 0, hz: 1480, len: 0.022, shape: 0.4 }], 8000),
  bomb_planted: () => notes(1.1, [{ at: 0, hz: 620, len: 0.1 }, { at: 0.16, hz: 620, len: 0.1 }, { at: 0.32, hz: 930, len: 0.24 }], 5200),
  defuse_tick: () => clicks(0.12, 193, [{ at: 0, hz: 2100, q: 7, decay: 0.01, gain: 0.8 }, { at: 0.03, hz: 3300, q: 8, decay: 0.006, gain: 0.5 }]),
  defused: () => notes(1, [{ at: 0, hz: 740, len: 0.08 }, { at: 0.11, hz: 988, len: 0.08 }, { at: 0.22, hz: 1480, len: 0.26 }], 6500),
  explosion: () => {
    const n = noise(197), m = noise(199), f = lowpass(), g = lowpass();
    let ph = 0;
    return render(3.4, (t) => {
      ph += (34 + 70 * Math.exp(-t / 0.09)) / RATE;
      const boom = Math.sin(TAU * ph) * env(t, 0.003, 0.5) * 1.6;
      const blast = f(n(), 260 + 5200 * Math.exp(-t / 0.09), 0.7) * env(t, 0.002, 0.42) * 2.6;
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
    return (t) => a(n(), 190 + 60 * Math.sin(TAU * t / 7)) * 2.4 + b(n(), 760, 8) * 0.16 * (1 + Math.sin(TAU * t / 3.5))
      + Math.sin(TAU * 50 * t) * 0.1 + Math.sin(TAU * 100 * t) * 0.05;
  })()),
  amb_desert: () => loop(8, (() => {
    const n = noise(227), a = bandpass(), b = lowpass();
    return (t) => a(n(), 420 + 260 * Math.sin(TAU * t / 8) + 90 * Math.sin(TAU * t / 2), 1.1) * (0.8 + 0.5 * Math.sin(TAU * t / 4)) + b(n(), 130) * 1.6;
  })()),
};

/** Seamless loop: the overhang is cross-faded into the start. */
function loop(seconds: number, gen: Gen): Float32Array<ArrayBuffer> {
  const x = 1.2, raw = render(seconds + x, gen, 0.5), n = Math.floor(seconds * RATE), m = Math.floor(x * RATE) - 400;
  const out = raw.slice(0, n);
  for (let i = 0; i < m; i++) { const k = i / m; out[i] = raw[i]! * Math.sqrt(k) + raw[n + i]! * Math.sqrt(1 - k); }
  return out;
}
