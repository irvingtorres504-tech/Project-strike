import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WEAPON_ORDER } from '@strike/shared';
import { RATE, SOUNDS } from '../src/audio/synth.ts';

const src = path.join(import.meta.dirname, '../src');
const code = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(path.join(src, f), 'utf8')).join('\n');

describe('synthesised sounds', () => {
  it.each(Object.keys(SOUNDS))('%s is audible, clean and ends in silence', (name) => {
    const s = SOUNDS[name]!();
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
    for (const w of WEAPON_ORDER) if (w !== 'knife') asked.add(`fire_${w}`);
    for (const m of ['concrete', 'metal', 'sand', 'wood']) for (let i = 0; i < 3; i++) asked.add(`step_${m}${i}`);
    for (const n of ['impact', 'impact_metal', 'knife_heavy', 'knife_swing', 'round_win', 'round_lose', 'hit', 'hit_head', 'bomb_key', 'defuse_tick', 'amb_industrial', 'amb_desert']) asked.add(n);
    expect([...asked].filter((n) => !(n in SOUNDS))).toEqual([]);
  });
});
