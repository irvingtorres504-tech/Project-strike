import { Phase, type Spawn } from '@strike/shared';
import type { Mode } from './mode.ts';
import type { Player } from './player.ts';
import type { Room } from './room.ts';
import { NOBODY } from './rules.ts';
import { farSpawn } from './spawns.ts';

/** Deathmatch: everyone for themselves until time runs out. Most kills wins. */
export class DeathmatchMode implements Mode {
  constructor(private readonly room: Room) {}

  get target(): number { return this.room.options.roundsToWin; }
  reset(): void {}
  spawnPoint(p: Player): Spawn { return farSpawn(this.room, p); }

  step(): void {
    const { room } = this;
    room.respawnWaiting();
    if (room.phase === Phase.Live) {
      if (!room.phaseOver) return;
      const top = room.deployed().sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)[0];
      return room.finishMatch('none', top?.idx ?? NOBODY);
    }
    if (room.deployed().length < 2) return;
    room.startMatch(0);
    room.setPhase(Phase.Live, room.rules.dmSeconds ?? room.options.dmMinutes * 60);
    room.respawnEveryone();
  }
}
