import { randomBytes } from 'node:crypto';
import type { Rules } from './game/room.ts';

const num = (key: string): number | undefined => {
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === '') return undefined;
  const v = Number(raw);
  if (!Number.isFinite(v) || v <= 0) throw new Error(`Environment variable ${key} must be a positive number, got "${raw}"`);
  return v;
};

const production = process.env.NODE_ENV === 'production';

function authSecret(): string {
  const s = process.env.AUTH_SECRET;
  if (s && s.length >= 16) return s;
  if (production) console.warn('[config] AUTH_SECRET is missing or shorter than 16 characters. Using a random one: guest profiles will reset on every restart.');
  return randomBytes(32).toString('hex');
}

/** Match timing can be tuned per deployment. Anything unset keeps the shared default. */
function rules(): Partial<Rules> {
  const set: [keyof Rules, string][] = [
    ['freezeSeconds', 'FREEZE_SECONDS'], ['liveSeconds', 'ROUND_SECONDS'], ['bombSeconds', 'BOMB_SECONDS'],
    ['endSeconds', 'ROUND_END_SECONDS'], ['matchEndSeconds', 'MATCH_END_SECONDS'], ['warmupCountdownSeconds', 'COUNTDOWN_SECONDS'],
    ['dmSeconds', 'DM_SECONDS'],
  ];
  return Object.fromEntries(set.map(([k, env]) => [k, num(env)]).filter(([, v]) => v !== undefined)) as Partial<Rules>;
}

export const config = {
  production,
  port: num('PORT') ?? 3001,
  /** Extra browser origins allowed to connect, for a client hosted on another domain. */
  clientOrigins: (process.env.CLIENT_ORIGIN ?? '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean),
  databaseUrl: process.env.DATABASE_URL?.trim() || null,
  maxRooms: num('MAX_ROOMS') ?? 40,
  authSecret: authSecret(),
  rules: rules(),
};
export type Config = typeof config;
