import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ABILITY_ORDER, POWER_ORDER, WEAPON_ORDER } from '@strike/shared';
import { RATE, SOUNDS } from '../src/audio/synth.ts';

const src = path.join(import.meta.dirname, '../src');
const code = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(path.join(src, f), 'utf8')).join('\n');

/** Every sound the grenades, abilities, crates and new modes were given. Others rely on these names. */
const ADDED = `fire_carbine fire_dmr fire_lmg fire_autopistol fire_revolver sprint_breath nade_pin nade_throw nade_bounce frag flashbang flash_ring
  smoke_pop fire_ignite fire_burn pickup drop_gun crate_incoming crate_land crate_open boost_ready ability_overdrive ability_aegis ability_recon
  ability_airstrike jet ability_blink ability_phantom shield_break power_dash power_updraft power_mend power_eclipse power_ember power_sonar
  zone_move zone_tick role_innocent role_impostor role_detective body_found amb_downtown`.split(/\s+/);
const NEW_GUNS = ['carbine', 'dmr', 'lmg', 'autopistol', 'revolver'];
const GUNS = WEAPON_ORDER.filter((w) => w !== 'knife');

const made = new Map<string, Float32Array>();
const sound = (name: string): Float32Array => { let s = made.get(name); if (!s) made.set(name, s = SOUNDS[name]!()); return s; };
const energy = (s: Float32Array, from = 0, to = Infinity): number => { let e = 0; for (let i = Math.floor(from * RATE); i < Math.min(s.length, to * RATE); i++) e += s[i]! ** 2; return e; };
const db = (a: number, b: number): number => 10 * Math.log10(a / b);

/** Energy in each octave from 50 Hz up, sampled at sixteen pitches per octave. */
function octaves(s: Float32Array, seconds: number): number[] {
  const n = Math.min(s.length, Math.floor(seconds * RATE));
  return Array.from({ length: 8 }, (_, o) => {
    let sum = 0;
    for (let k = 0; k < 16; k++) {
      const hz = 50 * 2 ** (o + k / 16), c = 2 * Math.cos(2 * Math.PI * hz / RATE);
      let a = 0, b = 0;
      for (let i = 0; i < n; i++) { const y = s[i]! + c * a - b; b = a; a = y; }
      sum += (a * a + b * b - c * a * b) * hz;
    }
    return sum;
  });
}
const pitch = (s: Float32Array): number => { const o = octaves(s, 1), all = o.reduce((a, b) => a + b); return 50 * 2 ** (o.reduce((a, e, i) => a + e * (i + 0.5), 0) / all); };

describe('synthesised sounds', () => {
  it.each(Object.keys(SOUNDS))('%s is audible, clean and ends in silence', (name) => {
    const s = sound(name);
    let peak = 0, sum = 0, energy = 0, bad = 0;
    for (const v of s) { if (!Number.isFinite(v)) bad++; peak = Math.max(peak, Math.abs(v)); sum += v; energy += v * v; }
    expect(bad).toBe(0);
    expect(peak).toBeGreaterThan(0.1);
    expect(peak).toBeLessThanOrEqual(1);
    expect(Math.sqrt(energy / s.length)).toBeGreaterThan(0.004);
    expect(Math.abs(sum / s.length)).toBeLessThan(0.03);
    expect(s.length / RATE).toBeLessThan(12);
    // Loops run on; everything else must not stop with a click.
    if (!name.startsWith('amb_')) expect(Math.abs(s.at(-1)!)).toBeLessThan(0.02);
  });

  it('every sound the game asks for exists', () => {
    const asked = new Set([...code.matchAll(/(?:play|play3d)\('([a-z_]+)'/g)].map((m) => m[1]!));
    for (const w of GUNS) asked.add(`fire_${w}`);
    for (const a of ABILITY_ORDER) asked.add(`ability_${a}`);
    for (const p of POWER_ORDER) asked.add(`power_${p}`);
    for (const m of ['concrete', 'metal', 'sand', 'wood']) for (let i = 0; i < 3; i++) asked.add(`step_${m}${i}`);
    for (const n of ['impact', 'impact_metal', 'knife_heavy', 'knife_swing', 'round_win', 'round_lose', 'hit', 'hit_head', 'bomb_key', 'defuse_tick', 'amb_industrial', 'amb_desert']) asked.add(n);
    for (const n of ADDED) asked.add(n);
    expect([...asked].filter((n) => !(n in SOUNDS))).toEqual([]);
  });

  it('every new gun can be told from every other by its spectrum', () => {
    const profile = new Map(GUNS.map((w) => { const o = octaves(sound(`fire_${w}`), 0.2), all = o.reduce((a, b) => a + b); return [w as string, o.map((e) => db(e, all))]; }));
    for (const a of NEW_GUNS) for (const b of GUNS) {
      if (a === b) continue;
      const apart = profile.get(a)!.reduce((sum, v, i) => sum + Math.abs(v - profile.get(b)![i]!), 0) / 8;
      expect(apart, `${a} and ${b}, mean difference per octave in dB`).toBeGreaterThan(2);
    }
  });

  it('the new guns have the character they were given', () => {
    const at = (w: string): number => pitch(sound(`fire_${w}`));
    expect(at('lmg')).toBeLessThan(at('rifle'));
    expect(at('dmr')).toBeGreaterThan(at('rifle'));
    expect(at('dmr')).toBeGreaterThan(at('sniper') * 1.5);
    expect(at('autopistol')).toBeGreaterThan(at('pistol') * 1.5);
    // The revolver is the only sidearm that keeps rolling.
    const rolling = (w: string): number => energy(sound(`fire_${w}`), 0.4);
    expect(db(rolling('revolver'), rolling('pistol'))).toBeGreaterThan(10);
  });

  it('the suppressed carbine is quieter than the rifle and leaves almost no tail', () => {
    const quiet = sound('fire_carbine'), loud = sound('fire_rifle');
    expect(db(energy(loud), energy(quiet))).toBeGreaterThan(8);
    expect(db(energy(loud, 0.12), energy(quiet, 0.12))).toBeGreaterThan(15);
  });

  it('sounds last as long as what they belong to', () => {
    const seconds: Record<string, [number, number]> = {
      fire_autopistol: [0.2, 0.5], fire_carbine: [0.2, 0.5], fire_lmg: [0.5, 1], fire_dmr: [0.8, 1.5], fire_revolver: [1.2, 2.2],
      frag: [1, 2], flashbang: [0.6, 1.5], flash_ring: [2.8, 3.2], fire_burn: [1, 1.4], jet: [1.8, 2.8], nade_bounce: [0.1, 0.4],
      ability_airstrike: [1.2, 2], ability_blink: [0.3, 0.9], power_dash: [0.25, 0.6], zone_tick: [0.05, 0.25], role_impostor: [1.5, 3.5],
    };
    for (const [n, [min, max]] of Object.entries(seconds)) { const s = sound(n).length / RATE; expect(s, n).toBeGreaterThanOrEqual(min); expect(s, n).toBeLessThanOrEqual(max); }
    expect(energy(sound('frag'), 1)).toBeLessThan(energy(sound('explosion'), 1) / 10);
    expect(energy(sound('flash_ring'), 2)).toBeLessThan(energy(sound('flash_ring'), 0, 1) / 10);
  });

  it('fire started once a second burns without gaps', () => {
    const s = sound('fire_burn'), level = (from: number, to: number): number => {
      let e = 0;
      for (let i = Math.floor(from * RATE); i < to * RATE; i++) e += (s[i % RATE]! + (s[i % RATE + RATE] ?? 0)) ** 2;
      return e / (to - from);
    };
    expect(Math.abs(db(level(0, 0.25), level(0.25, 1)))).toBeLessThan(4);
  });

  it('nobody can mistake one role for another', () => {
    const [bad, good] = [pitch(sound('role_impostor')), pitch(sound('role_innocent'))];
    expect(bad).toBeLessThan(300);
    expect(good).toBeGreaterThan(600);
    expect(pitch(sound('role_detective'))).toBeLessThan(good / 1.3);
  });
});
