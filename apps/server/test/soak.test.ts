import { describe, expect, it } from 'vitest';
import {
  ABILITY_ORDER, AEGIS, Btn, CRATE, GAME_MODES, isRoundMode, isTeamMode, MAP_IDS, NADE_MAX, Phase, POWER_ORDER, POWERS, PRIMARIES, rng, SECONDARIES,
  STREAK_KILLS, TICK_RATE,
  type GameMode, type MapId,
} from '@strike/shared';
import type { Player } from '../src/game/player.ts';
import { Room } from '../src/game/room.ts';
import { base, Bot } from './bot.ts';

const SECONDS = 120;
const BUTTONS = Object.values(Btn);
const rules = {
  freezeSeconds: 0.5, liveSeconds: 25, bombSeconds: 5, endSeconds: 0.5, matchEndSeconds: 1, warmupCountdownSeconds: 0.5, plantSeconds: 0.4, defuseSeconds: 0.4,
  dmSeconds: 40, zoneSeconds: 8, hotspotSeconds: 40, prepSeconds: 1, impostorSeconds: 25, firstCrateSeconds: 1, crateSeconds: 3,
};

/** Keys held for random stretches, like somebody mashing the keyboard, with a bias towards moving and shooting. */
class Masher {
  private until = 0;
  constructor(readonly bot: Bot, private readonly rand: () => number) {}
  think(tick: number): void {
    const { bot, rand } = this;
    bot.yaw += (rand() - 0.5) * 0.2;
    if (tick < this.until) return;
    this.until = tick + 3 + Math.floor(rand() * 40);
    let b = rand() < 0.8 ? Btn.Forward : 0;
    for (let i = 0; i < 3; i++) b |= BUTTONS[Math.floor(rand() * BUTTONS.length)]!;
    if (rand() < 0.35) b |= Btn.Fire;
    bot.buttons = b;
    bot.pitch = (rand() - 0.6) * 0.8;
    // Now and then right at somebody, so there are kills on any map.
    const other = [...bot.room.players.values()][Math.floor(rand() * bot.room.players.size)]!;
    if (rand() < 0.5 && other.alive && other !== bot.p) { const { x, y, z } = other.sim; bot.aim(x, y + 1.2, z); }
  }
}

function check(room: Room, p: Player): void {
  const s = p.sim, { size } = room.map.def, where = `${p.name} at tick ${room.tick}`;
  const all = [s.x, s.y, s.z, s.vx, s.vy, s.vz, s.crouch, s.cooldown, s.reload, s.draw, s.recoil, s.punchPitch, s.punchYaw, s.ads, s.stamina, s.sprint, s.throwT, s.haste, s.dash, p.hp, p.armor, p.overshield, p.score];
  if (!all.every(Number.isFinite)) throw new Error(`not a number: ${where} ${all}`);
  if (p.alive && (Math.abs(s.x) > size.x || Math.abs(s.z) > size.z || s.y < -12 || s.y > 80)) throw new Error(`outside the map: ${where} ${s.x} ${s.y} ${s.z}`);
  if (p.hp < 0 || p.hp > 100 || p.armor < 0 || p.armor > 100 || p.overshield < 0 || p.overshield > AEGIS.shield || (p.alive && p.hp === 0)) throw new Error(`health: ${where} ${p.hp} ${p.armor} ${p.overshield}`);
  if (s.boost < 0 || s.boost > STREAK_KILLS || s.nades.some((n) => n < 0 || n > NADE_MAX) || s.powerN < 0 || (s.power === null) !== (s.powerN === 0)) throw new Error(`kit: ${where} ${JSON.stringify(s)}`);
  if (s.slot < 2 && (s.slot ? s.secondary : s.primary) === null) throw new Error(`empty hands: ${where}`);
  if (s.mag.some((n) => n < 0) || s.reserve.some((n) => n < 0)) throw new Error(`ammunition: ${where}`);
}

/** Whatever happens, nobody's client is told a role or a culprit it should not know while an Impostor round is on. */
function audit(room: Room, { p, states, events }: Bot): void {
  if (room.options.mode !== 'impostor' || room.phase !== Phase.Live) return;
  for (const e of states.at(-1)?.players ?? []) {
    const o = room.players.get(e.idx);
    if (!o || o === p) continue;
    const known = o.role === 'detective' || o.exposed || (o.role === 'impostor' && p.role === 'impostor');
    if (e.role !== (known ? o.role : null)) throw new Error(`${p.name} (${p.role}) was told that ${o.name} is ${e.role}`);
    if (!e.alive && !o.exposed && !o.absent && o.role) throw new Error(`${p.name} was told that ${o.name} is dead`);
  }
  for (const e of events) if (e.k === 'kill' && e.victim !== p.idx && e.killer !== p.idx && !(e.secret && e.killer === 255 && e.w === 'unknown')) throw new Error(`${p.name} was told about a kill`);
}

function soak(mode: GameMode, map: MapId, seed: number): Record<string, number> {
  const rand = rng(seed), room = new Room('SOAK', { ...base, mode, map, roundsToWin: 3 }, rules), players: Masher[] = [], seen: Record<string, number> = {};
  const matches: number[] = [];
  room.onMatchEnd = (r) => { matches.push(room.tick); expect(r.players.filter((p) => p.won).length).toBeLessThanOrEqual(isTeamMode(mode) ? 5 : 1); };
  let names = 0;
  const enter = (): void => {
    const b = new Bot(room, `B${++names}`), pick = <T>(l: readonly T[]): T => l[Math.floor(rand() * l.length)]!;
    b.join(undefined, { primary: pick(PRIMARIES), secondary: pick(SECONDARIES), ability: pick(ABILITY_ORDER) });
    players.push(new Masher(b, rand));
  };
  for (let i = 0; i < 6 + Math.floor(rand() * 5); i++) enter();

  for (let i = 0; i < SECONDS * TICK_RATE; i++) {
    for (const m of players) if (m.bot.p.connected) { m.think(room.tick); m.bot.send(); }
    // Give out power faster than play would, so all of it gets used.
    if (i % 60 === 0) {
      const p = players[Math.floor(rand() * players.length)]!.bot.p;
      p.sim.boost = STREAK_KILLS;
      if (rand() < 0.5) { p.sim.power = POWER_ORDER[Math.floor(rand() * POWER_ORDER.length)]!; p.sim.powerN = POWERS[p.sim.power].uses; }
    }
    // Bring two together now and then: the maps are large.
    if (i % 45 === 20) {
      const [p, q] = [0, 0].map(() => players[Math.floor(rand() * players.length)]!.bot.p) as [Player, Player];
      if (p.alive && q.alive) Object.assign(p.sim, { x: q.sim.x, y: q.sim.y, z: q.sim.z, crouch: 1 });
    }
    // People come, go, lose their connection, change sides and kit.
    if (i % 300 === 299) {
      const k = Math.floor(rand() * players.length), { bot } = players[k]!, what = rand();
      if (what < 0.25 && players.length > 6) { room.leave(bot.p); players.splice(k, 1); }
      else if (what < 0.5 && players.length < 10) enter();
      else if (what < 0.7) { if (bot.p.connected) room.disconnect(bot.p); else { bot.seq = 0; room.resume(bot.p, bot.sink); } }
      else if (what < 0.85) room.setTeam(bot.p, rand() < 0.5 ? 'attackers' : 'defenders');
      else room.setLoadout(bot.p, { primary: 'smg', secondary: 'revolver', ability: 'phantom' });
    }
    room.step();
    for (const p of room.players.values()) check(room, p);
    if (room.items.guns.length > 24 || room.items.crates.length > CRATE.max) throw new Error('too many things lying around');
    for (const { bot } of players) {
      audit(room, bot);
      for (const e of bot.events) seen[e.k] = (seen[e.k] ?? 0) + 1;
      bot.events.length = bot.states.length = 0;
    }
  }
  seen.matches = matches.length;
  return seen;
}

describe.each(MAP_IDS)('minutes of button mashing on %s', (map) => {
  it.each(GAME_MODES)('%s', (mode) => {
    const seen = soak(mode, map, 1000 + GAME_MODES.indexOf(mode) * 7 + MAP_IDS.indexOf(map));
    for (const k of ['kill', 'nade', 'boom', 'ability', 'power', 'world', 'gunTaken', 'crateDrop', 'shot', 'hit'] as const) expect(seen[k] ?? 0, k).toBeGreaterThan(0);
    if (isRoundMode(mode)) expect(seen.roundEnd).toBeGreaterThan(0); else expect(seen.matches).toBeGreaterThan(0);
  });
});
