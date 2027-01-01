import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GAME_MODES, HOTSPOT, IMPOSTOR } from '@strike/shared';
import { sanitizeOptions } from '../src/game/manager.ts';
import type { Rules } from '../src/game/rules.ts';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

/** The configuration as a server started with these variables would read it. */
async function rulesWith(env: Record<string, string>): Promise<Partial<Rules>> {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.resetModules();
  return (await import('../src/config.ts')).config.rules;
}

describe('settings from the environment', () => {
  const timings = {
    HOTSPOT_MOVE_SECONDS: ['zoneSeconds', 20], HOTSPOT_LIMIT_SECONDS: ['hotspotSeconds', 90], IMPOSTOR_PREP_SECONDS: ['prepSeconds', 2],
    IMPOSTOR_ROUND_SECONDS: ['impostorSeconds', 30], IMPOSTOR_MIN_PLAYERS: ['impostorMinPlayers', 4], CRATE_FIRST_SECONDS: ['firstCrateSeconds', 1.5],
    CRATE_EVERY_SECONDS: ['crateSeconds', 6], DM_SECONDS: ['dmSeconds', 50], BOMB_SECONDS: ['bombSeconds', 11],
  } as const;

  it('set the rules they are named after, and are all documented', async () => {
    const rules = await rulesWith(Object.fromEntries(Object.entries(timings).map(([k, [, v]]) => [k, String(v)])));
    expect(rules).toEqual(Object.fromEntries(Object.values(timings)));
    const example = readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8');
    for (const k of Object.keys(timings)) expect(example).toMatch(new RegExp(`^${k}=$`, 'm'));
  });

  it('are refused when they make no sense', async () => {
    await expect(rulesWith({ IMPOSTOR_MIN_PLAYERS: '1' })).rejects.toThrow(/at least 2/);
    await expect(rulesWith({ IMPOSTOR_MIN_PLAYERS: '', CRATE_EVERY_SECONDS: 'often' })).rejects.toThrow(/positive number/);
  });
});

describe('room settings', () => {
  it('accept every mode and hotspot goal on offer, and nothing else', () => {
    for (const mode of GAME_MODES) expect(sanitizeOptions({ mode }).mode).toBe(mode);
    for (const hotspotGoal of HOTSPOT.goalOptions) expect(sanitizeOptions({ hotspotGoal }).hotspotGoal).toBe(hotspotGoal);
    expect(sanitizeOptions({ mode: 'zombies', hotspotGoal: 3 })).toMatchObject({ mode: 'bomb', hotspotGoal: 150 });
    const now = sanitizeOptions({ mode: 'hotspot', hotspotGoal: 75 });
    expect(sanitizeOptions({ map: 'desert', hotspotGoal: '75' }, now)).toEqual({ ...now, map: 'desert' });
  });

  it('never make a room too small for its mode', () => {
    expect(sanitizeOptions({ mode: 'impostor', maxPlayers: 2 }).maxPlayers).toBe(IMPOSTOR.minPlayers);
    expect(sanitizeOptions({ mode: 'impostor' }, sanitizeOptions({ maxPlayers: 2 })).maxPlayers).toBe(IMPOSTOR.minPlayers);
    expect(sanitizeOptions({ mode: 'bomb', maxPlayers: 2 }).maxPlayers).toBe(2);
  });
});
