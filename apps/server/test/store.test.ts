import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { GuestAuth } from '../src/auth.ts';
import { MemoryStore, openStore, PostgresStore, type Queryable, type Store } from '../src/store.ts';

const match = {
  mode: 'bomb', map: 'desert',
  players: [
    { guestId: 'a', name: 'Ana', kills: 12, deaths: 4, won: true },
    { guestId: 'b', name: "Robert'); DROP TABLE strike_players;--", kills: 9, deaths: 8, won: false },
  ],
};

async function exercise(store: Store): Promise<void> {
  await store.init();
  await store.init();
  await store.recordMatch(match);
  // The same guest in two seats counts as one person who played one match.
  await store.recordMatch({ ...match, players: [{ guestId: 'a', name: 'Ana', kills: 1, deaths: 1, won: false }, { guestId: 'a', name: 'Ana II', kills: 2, deaths: 0, won: false }] });
  await store.recordMatch({ ...match, players: [] });
  expect(await store.leaderboard(10)).toEqual([
    { name: 'Ana II', kills: 15, deaths: 5, wins: 1, matches: 2 },
    { name: match.players[1]!.name, kills: 9, deaths: 8, wins: 0, matches: 1 },
  ]);
  expect(await store.leaderboard(1)).toHaveLength(1);
  await store.close();
}

describe('statistics store', () => {
  it('works in memory', () => exercise(new MemoryStore()));

  it('works on a real PostgreSQL engine', async () => {
    const db = new PGlite();
    const q: Queryable = { query: (text, values) => db.query(text, values as unknown[]), end: () => db.close() };
    await exercise(new PostgresStore(q));
  });

  it('falls back to memory when the database is unreachable', async () => {
    expect((await openStore('postgres://u:p@127.0.0.1:1/none')).kind).toBe('memory');
  });
});

describe('guest identity', () => {
  it('recognises its own tokens and replaces forged ones', async () => {
    const auth = new GuestAuth('secret-secret-secret');
    const a = await auth.authenticate(undefined);
    expect((await auth.authenticate(a.token)).id).toBe(a.id);
    expect((await auth.authenticate(`${a.id}.forged`)).id).not.toBe(a.id);
    expect((await new GuestAuth('another-secret-here').authenticate(a.token)).id).not.toBe(a.id);
  });
});
