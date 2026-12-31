import { isTeamMode, type GameMode, type RoomState, type RosterEntry, type Team } from '@strike/shared';
import type { HudState } from '../state/hud.ts';
import { TEAM_NAME } from './kit.tsx';

/** Best first, by whatever decides this mode. */
export function ranked(mode: GameMode, players: RosterEntry[]): RosterEntry[] {
  const points = mode === 'impostor' || mode === 'hotspot';
  return [...players].sort((a, b) => (points ? b.score - a.score : 0) || b.kills - a.kills || a.deaths - b.deaths);
}

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** The two lines at the top of the results. */
export function outcome(room: RoomState, result: NonNullable<HudState['result']>, myIdx: number): { title: string; line: string; won: boolean } {
  const { players, mode } = room, champion = players.find((p) => p.idx === result.winnerIdx);
  if (!isTeamMode(mode)) {
    const won = result.winnerIdx === myIdx;
    const how = !champion ? '' : mode === 'impostor' ? ` with ${count(champion.score, 'point')}` : ` with ${count(champion.kills, 'kill')}`;
    return { won, title: won ? 'Victory' : champion ? 'Defeat' : 'Draw', line: champion ? `${champion.name} wins the match${how}.` : 'Nobody wins the match.' };
  }
  const high = Math.max(room.scoreAttackers, room.scoreDefenders), low = Math.min(room.scoreAttackers, room.scoreDefenders);
  if (result.winner === 'none') return { won: false, title: 'Draw', line: `Both teams end level at ${high}.` };
  const won = players.find((p) => p.idx === myIdx)?.team === result.winner;
  const best = [...players].sort((a, b) => b.kills * 2 + b.assists - (a.kills * 2 + a.assists))[0];
  const star = best && best.kills > 0 ? ` Best player: ${best.name}, ${count(best.kills, 'kill')}.` : '';
  return { won, title: won ? 'Victory' : 'Defeat', line: `${TEAM_NAME[result.winner as Team]} win ${high} to ${low}.${star}` };
}