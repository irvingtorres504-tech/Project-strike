import {
  ABILITIES, IMPOSTOR, isSecondary, STREAK_KILLS, WEAPONS, type GameMode, type GunItem, type PlayerSim, type Role, type RoundReason, type Side, type Team,
} from '@strike/shared';
import { bindLabel, type ActionId } from '../state/binds.ts';
import type { Banner } from '../state/hud.ts';
import { settings } from '../state/settings.ts';

/** What the match says to the player, apart from the phrases that only one event uses. */

export const key = (a: ActionId): string => bindLabel(settings().binds, a);

/** "Ana", "Ana and Leo", "Ana, Leo and Sam". */
export const listed = (names: string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`);

export const ROLE_NAME: Record<Role, string> = { innocent: 'Innocent', detective: 'Detective', impostor: 'Impostor' };
/** Detectives borrow the defenders' blue. */
export const ROLE_TONE: Record<Role, Banner['tone']> = { innocent: 'good', detective: 'defenders', impostor: 'bad' };
/** Completes "Leo was ...". */
export const ROLE_WAS: Record<Role, string> = { innocent: 'innocent', detective: 'the detective', impostor: 'an impostor' };
export const sideOf = (r: Role): Side => (r === 'impostor' ? 'impostors' : 'innocents');

export function roleReveal(role: Role, mates: string[]): { title: string; sub: string } {
  if (role === 'impostor') return { title: 'You are an impostor', sub: mates.length ? `Kill the others. ${listed(mates)} ${mates.length > 1 ? 'are' : 'is'} with you` : 'Kill the others without being caught' };
  if (role === 'detective') return { title: 'You are the detective', sub: 'Inspect bodies for clues. Everyone knows who you are' };
  return { title: 'You are innocent', sub: 'Somebody here is not. Stay alive and work out who' };
}

/** `zone` is where a Hotspot match opens. */
export const matchStart = (mode: GameMode, zone: string): string =>
  ({ bomb: 'Good luck', deathmatch: 'Free-for-all', hotspot: `First zone: ${zone}. Hold it alone to score`, impostor: 'Trust nobody' })[mode];

export function roundStart(mode: GameMode, round: number, swapped: boolean, team: Team): { title: string; sub: string } {
  if (mode === 'impostor') return { title: `Round ${round}`, sub: `Spread out. Roles are dealt in ${IMPOSTOR.prepSeconds} seconds` };
  return { title: swapped ? 'Sides swapped' : `Round ${round}`, sub: team === 'attackers' ? 'Plant the charge at A or B' : 'Hold both sites' };
}

/** `impostors` are the names revealed when an Impostor round is over. */
export function roundEnd(winner: Side, reason: RoundReason, impostors: string[]): { title: string; sub: string } {
  if (winner === 'innocents' || winner === 'impostors') {
    const who = impostors.length ? `${listed(impostors)} ${impostors.length > 1 ? 'were the impostors' : 'was the impostor'}` : '';
    const why = reason === 'time' ? 'Time ran out' : winner === 'impostors' ? 'Nobody else is left' : reason === 'forfeit' ? 'The impostors left' : 'No impostor is left';
    return { title: winner === 'innocents' ? 'Innocents win the round' : 'Impostors win the round', sub: who ? `${why}. ${who}` : why };
  }
  return {
    title: winner === 'attackers' ? 'Attackers win the round' : 'Defenders win the round',
    sub: { elimination: 'Enemy team eliminated', time: 'Time ran out', exploded: 'Target destroyed', defused: 'Charge defused', forfeit: 'Opponents left' }[reason],
  };
}

/** Completes "Press E to ...". */
export function gunPrompt(g: GunItem, s: PlayerSim): string {
  return `${(isSecondary(g.w) ? s.secondary : s.primary) ? 'swap for' : 'take'} the ${WEAPONS[g.w].name}`;
}

/** Shown one after another while waiting for a match. */
export function hints(mode: GameMode, s: PlayerSim): string[] {
  const goal: Record<GameMode, string> = {
    bomb: `Attackers plant with ${key('use')} inside a site. Defenders hold ${key('use')} next to the charge to defuse it`,
    hotspot: 'A zone scores a point per second for the team that holds it alone',
    impostor: `Press ${key('use')} next to a body to find out who it was`,
    deathmatch: 'Most kills when the time runs out wins',
  };
  return [
    `${settings().toggleSprint ? 'Press' : 'Hold'} ${key('sprint')} while moving forward to sprint`,
    goal[mode],
    `${key('nade')} throws a grenade, ${key('nadeNext')} changes which one`,
    `${STREAK_KILLS} kills charge ${ABILITIES[s.ability].name}. Then press ${key('ability')}`,
    `${key('drop')} drops your gun. Anybody can pick it up with ${key('use')}`,
    `Supply crates hold a power. Use it with ${key('power')}`,
  ];
}
