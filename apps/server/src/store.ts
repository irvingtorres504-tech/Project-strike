import type { LeaderboardRow } from '@strike/shared';
import type { MatchResult } from './game/room.ts';

export interface Store {
  readonly kind: 'memory' | 'postgres';
  init(): Promise<void>;
  recordMatch(r: MatchResult): Promise<void>;
  leaderboard(limit: number): Promise<LeaderboardRow[]>;
  close(): Promise<void>;
}

/** One row per person: a guest may hold two seats, such as an old tab that is still waiting to time out. */
function byGuest(r: MatchResult): MatchResult['players'] {
  const out = new Map<string, MatchResult['players'][number]>();
  for (const p of r.players) {
    const o = out.get(p.guestId);
    out.set(p.guestId, o ? { ...p, kills: o.kills + p.kills, deaths: o.deaths + p.deaths, won: o.won || p.won } : p);
  }
  return [...out.values()];
}

/** Default store: statistics last until the server restarts. */
export class MemoryStore implements Store {
  readonly kind = 'memory';
  private readonly rows = new Map<string, LeaderboardRow>();

  async init(): Promise<void> {}
  async close(): Promise<void> {}

  async recordMatch(r: MatchResult): Promise<void> {
    for (const p of byGuest(r)) {
      const row = this.rows.get(p.guestId) ?? { name: p.name, kills: 0, deaths: 0, wins: 0, matches: 0 };
      row.name = p.name;
      row.kills += p.kills; row.deaths += p.deaths; row.matches++; row.wins += p.won ? 1 : 0;
      this.rows.set(p.guestId, row);
    }
  }

  async leaderboard(limit: number): Promise<LeaderboardRow[]> {
    return [...this.rows.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths).slice(0, limit);
  }
}

/** The part of a pg Pool this store uses. */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
  end(): Promise<void>;
}

export class PostgresStore implements Store {
  readonly kind = 'postgres';
  constructor(private readonly db: Queryable) {}

  async init(): Promise<void> {
    await this.db.query(`CREATE TABLE IF NOT EXISTS strike_players (
      id text PRIMARY KEY,
      name text NOT NULL,
      kills integer NOT NULL DEFAULT 0,
      deaths integer NOT NULL DEFAULT 0,
      wins integer NOT NULL DEFAULT 0,
      matches integer NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await this.db.query('CREATE INDEX IF NOT EXISTS strike_players_kills ON strike_players (kills DESC)');
  }

  async recordMatch(r: MatchResult): Promise<void> {
    if (!r.players.length) return;
    // One statement, so a match is recorded completely or not at all.
    const values: unknown[] = [];
    const rows = byGuest(r).map((p, i) => {
      values.push(p.guestId, p.name, p.kills, p.deaths, p.won ? 1 : 0);
      const n = i * 5;
      return `($${n + 1}, $${n + 2}, $${n + 3}::int, $${n + 4}::int, $${n + 5}::int, 1)`;
    });
    await this.db.query(
      `INSERT INTO strike_players (id, name, kills, deaths, wins, matches) VALUES ${rows.join(', ')}
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         kills = strike_players.kills + EXCLUDED.kills,
         deaths = strike_players.deaths + EXCLUDED.deaths,
         wins = strike_players.wins + EXCLUDED.wins,
         matches = strike_players.matches + 1,
         updated_at = now()`, values);
  }

  async leaderboard(limit: number): Promise<LeaderboardRow[]> {
    const { rows } = await this.db.query(
      'SELECT name, kills, deaths, wins, matches FROM strike_players ORDER BY kills DESC, deaths ASC LIMIT $1', [limit]);
    return rows as LeaderboardRow[];
  }

  async close(): Promise<void> { await this.db.end(); }
}

/** Postgres when configured and reachable, otherwise memory: a database outage never stops the game. */
export async function openStore(databaseUrl: string | null): Promise<Store> {
  if (databaseUrl) {
    try {
      const { default: pg } = await import('pg');
      const pool = new pg.Pool({ connectionString: databaseUrl, max: 4, connectionTimeoutMillis: 8000 });
      pool.on('error', (err) => console.error('[db] idle connection error:', err.message));
      const store = new PostgresStore(pool);
      await store.init();
      console.log('[db] connected to PostgreSQL');
      return store;
    } catch (err) {
      console.error('[db] PostgreSQL is unavailable, keeping statistics in memory:', (err as Error).message);
    }
  }
  const store = new MemoryStore();
  await store.init();
  return store;
}
