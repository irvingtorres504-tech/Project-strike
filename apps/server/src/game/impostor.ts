import { IMPOSTOR, Phase, TICK_RATE, WEAPONS, type Cause, type Role, type RosterEntry, type RoundReason, type Spawn, type WeaponId } from '@strike/shared';
import type { Body } from './items.ts';
import type { Mode } from './mode.ts';
import type { Player } from './player.ts';
import type { Room } from './room.ts';
import { NOBODY } from './rules.ts';
import { farSpawn } from './spawns.ts';

type Tally = Pick<RosterEntry, 'kills' | 'deaths' | 'assists' | 'damage' | 'headshots'>;
const tally = ({ kills, deaths, assists, damage, headshots }: Player): Tally => ({ kills, deaths, assists, damage, headshots });

const isImpostor = (role: Role | null): boolean => role === 'impostor';

/** Impostor: a few players are secretly out to kill the rest, who have to work out whom to trust. */
export class ImpostorMode implements Mode {
  /** Points of this round, held back until it ends so the scoreboard gives nothing away. */
  private readonly earned = new Map<Player, number>();
  /** What the scoreboard said when the round went live. */
  private readonly before = new Map<Player, Tally>();
  private lastImpostors = new Set<Player>();

  constructor(private readonly room: Room) {}

  get target(): number { return this.room.options.roundsToWin; }
  get secret(): boolean { return this.room.phase === Phase.Live; }
  /** Nobody can shoot yet, so being seen hardly matters: what counts is spreading out. */
  spawnPoint(p: Player): Spawn { return farSpawn(this.room, p, 2); }

  reset(): void {
    this.earned.clear();
    this.before.clear();
    for (const p of this.room.players.values()) { p.role = null; p.exposed = false; }
  }

  step(): void {
    const { room } = this, least = room.rules.impostorMinPlayers, ready = room.deployed().length >= least;
    if (room.phase < Phase.Freeze) return room.stepWarmup(ready, () => { room.startMatch(this.target); this.beginRound(); });
    // Leaving after the last round does not undo the match.
    const decided = room.phase === Phase.RoundEnd && room.round >= room.goal;
    if (!ready && !decided) return room.abandon();
    switch (room.phase) {
      case Phase.Freeze:
        room.respawnWaiting();
        // With too few online the roles would mean nothing: hold the round for whoever dropped out.
        if (room.deployed().filter((p) => p.connected).length < least) room.holdPhase(room.rules.prepSeconds);
        if (room.phaseOver) this.goLive();
        break;
      case Phase.Live:
        if (!this.standing(false)) this.endRound('impostors');
        else if (!this.standing(true)) this.endRound('innocents');
        else if (room.phaseOver) this.endRound('innocents', 'time');
        break;
      case Phase.RoundEnd:
        if (!room.phaseOver) break;
        if (room.round < room.goal) this.beginRound(); else this.finish();
        break;
    }
  }

  /** Whether anyone is left on the impostors' side, or on the other. */
  private standing(impostors: boolean): boolean {
    for (const p of this.room.players.values()) if (p.alive && p.role && isImpostor(p.role) === impostors) return true;
    return false;
  }

  /* ---------------- Rounds ---------------- */

  private beginRound(): void {
    this.reset();
    this.room.beginRound(this.room.rules.prepSeconds);
    this.room.broadcast({ k: 'roundStart', round: this.room.round, swapped: false });
  }

  private goLive(): void {
    const { room } = this;
    this.deal(room.list().filter((p) => p.alive));
    for (const p of room.players.values()) this.before.set(p, tally(p));
    room.setPhase(Phase.Live, room.rules.impostorSeconds);
    room.broadcast({ k: 'roundLive' });
    for (const p of room.players.values()) this.tellRole(p);
  }

  private deal(all: Player[]): void {
    for (let i = all.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [all[i], all[j]] = [all[j]!, all[i]!];
    }
    // Whoever had the job last round goes to the end of the line.
    const line = [...all.filter((p) => !this.lastImpostors.has(p)), ...all.filter((p) => this.lastImpostors.has(p))];
    const n = Math.max(1, Math.floor(all.length / IMPOSTOR.playersPerImpostor));
    this.lastImpostors = new Set(line.slice(0, n));
    for (const p of all) p.role = this.lastImpostors.has(p) ? 'impostor' : 'innocent';
    if (all.length >= IMPOSTOR.detectiveFrom) all.find((p) => p.role === 'innocent')!.role = 'detective';
  }

  /** Also for somebody who reconnects in the middle of a round. */
  tellRole(p: Player): void {
    if (!p.role || !this.secret) return;
    const mates = isImpostor(p.role) ? this.room.list().filter((q) => q !== p && isImpostor(q.role)).map((q) => q.idx) : [];
    this.room.emit(p, { k: 'role', role: p.role, mates });
  }

  private endRound(winner: 'innocents' | 'impostors', why?: RoundReason): void {
    const { room } = this, bad = winner === 'impostors';
    // The losing side was wiped out, unless all that happened is that they left.
    const killed = room.list().some((p) => p.role && isImpostor(p.role) !== bad && p.deaths > (this.before.get(p)?.deaths ?? 0));
    for (const p of room.players.values()) if (p.role && isImpostor(p.role) === bad) this.earn(p, IMPOSTOR.points.win);
    for (const [p, n] of this.earned) p.score += n;
    this.earned.clear();
    for (const b of room.items.bodies) if (!b.found) { b.found = true; room.items.changed = true; }
    room.setPhase(Phase.RoundEnd, room.rules.endSeconds);
    room.broadcast({ k: 'roundEnd', winner, reason: why ?? (killed ? 'elimination' : 'forfeit') });
  }

  private finish(): void {
    const top = this.room.deployed().sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths)[0];
    this.room.finishMatch('none', top?.idx ?? NOBODY);
  }

  private earn(p: Player, n: number): void { this.earned.set(p, (this.earned.get(p) ?? 0) + n); }

  /* ---------------- Deaths and secrets ---------------- */

  onKill(victim: Player, killer: Player | null, cause: Cause): void {
    const { room } = this, { points } = IMPOSTOR;
    if (this.secret && killer?.role && victim.role) this.earn(killer, isImpostor(killer.role) === isImpostor(victim.role) ? points.ally : points.enemy);
    if (!this.secret && room.phase !== Phase.RoundEnd) return;
    const a = victim.sim, b = killer?.sim;
    room.items.addBody(victim, { cause, tick: room.tick, distance: b ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : null }, !this.secret);
  }

  mask(e: RosterEntry, p: Player, viewer: Player): void {
    e.role = p.role;
    if (!this.secret) return;
    const old = this.before.get(p) ?? tally(p);
    // An assist would tell even its owner that somebody died.
    e.assists = old.assists;
    if (p === viewer) return;
    if (!p.exposed && p.role !== 'detective' && !(isImpostor(viewer.role) && isImpostor(p.role))) e.role = null;
    Object.assign(e, old);
    e.alive = !p.absent && (p.alive || (p.role !== null && !p.exposed));
  }

  inspect(p: Player, body: Body): void {
    const { room } = this;
    if (!this.secret || !p.role) return;
    body.found = body.who.exposed = room.items.changed = true;
    this.earn(p, IMPOSTOR.points.inspect);
    // The roster has to be there before the event that names the victim.
    room.markDirty(true);
    const e = { k: 'bodyFound', by: p.idx, victim: body.victim, name: body.who.name, role: body.who.role!, clue: '' } as const;
    room.broadcast(e, p);
    room.emit(p, p.role === 'detective' ? { ...e, clue: this.clue(body) } : e);
  }

  private clue({ death: { cause, tick, distance } }: Body): string {
    const ago = `${Math.max(1, Math.round((this.room.tick - tick) / TICK_RATE))} s ago`;
    if (cause === 'fall') return `Died ${ago} from a fall`;
    if (cause === 'frag') return `Killed ${ago} by a frag grenade`;
    if (cause === 'fire') return `Killed ${ago} by fire`;
    if (cause === 'airstrike') return `Killed ${ago} by an airstrike`;
    if (cause === 'knife') return `Killed ${ago} with a knife`;
    return `Killed ${ago} with the ${WEAPONS[cause as WeaponId].name}, from ${Math.max(1, Math.round(distance ?? 1))} m away`;
  }
}
