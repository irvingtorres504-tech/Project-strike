# Architecture

```
packages/shared   Rules both sides must agree on: movement, collision, weapons, maps, wire format
apps/server       Node, Express and Socket.IO: rooms, simulation, hit validation, statistics
apps/client       React, React Three Fiber and Tailwind: prediction, rendering, sound, interface
e2e               Browser tests that play real matches, and a load test
```

## The server decides

The server runs each room at 60 ticks per second and owns everything that matters: positions, health, ammunition,
kills, the charge, rounds and scores. A client sends only which buttons are held and where it is looking.

- **Inputs** arrive 30 times a second, two ticks per packet, in a compact binary format. Malformed packets are dropped.
- **Speed limits.** Each player earns one input per tick, with a reserve of a quarter of a second for network jitter.
  Sending more does not move you faster.
- **Shots** are traced on the server. Before testing a hit it moves the other players back to where the shooter saw
  them, by at most 400 ms.
- **Snapshots** go out 20 times a second, also in binary. A connection that falls behind skips them instead of queueing.
- **Room state is written for each recipient.** In Impostor mode it hides roles, deaths and scores that player may not know.
- **Things on the ground** (guns, crates, clouds, bodies) are sent as one whole list, only in the tick it changes and to
  whoever arrives. Grenades are announced once: every client steps the same flight, and only the moment they go off is sent.

`Room` owns the players, the clock and combat. Each mode is a module next to it (`bomb.ts`, `hotspot.ts`, `impostor.ts`,
`deathmatch.ts`), and so are things on the ground (`items.ts`) and grenades, abilities and powers (`powers.ts`).
## The client hides the delay

- **Your own actions are predicted.** Movement, sprint, throws, abilities and crate powers go through the same `stepPlayer`
  function on both sides. When a snapshot arrives the client restarts from the server's state and replays the inputs the
  server has not seen. Picking things up is not predicted: it happens when the server says so.
- **Other players are interpolated** about 100 ms in the past, more when the connection jitters.
- **Shots feel instant.** Sound, recoil, tracers and impacts play at once. Hit markers and damage wait for the server.
  Spread comes from a seed both sides compute, so the tracer you see is the bullet the server tests.

## Why not Rapier

The brief suggested Rapier or another suitable engine. This project uses its own small collision code, in
`packages/shared/src/world.ts` and `sim.ts`. Prediction depends on the client and server getting exactly the same
answer when they replay the same inputs, dozens of times per second. Boxes in a uniform grid with a kinematic player
are enough for these maps, cost little to replay, and are easy to test. A general rigid-body engine would add about a
megabyte of WebAssembly for features the game does not use.

## Rooms and connections

`RoomManager` holds every room in memory and one timer drives them all. An error in one room closes that room only.

A browser tab has a session token. If the page reloads or the network drops, the same tab gets its seat back:
the character stays in the world for 8 seconds and the seat, team and score are kept for 90. Between rounds the match
waits for a side whose players are all disconnected.

Guests have a signed token in local storage. `AuthProvider` in `apps/server/src/auth.ts` is where real accounts start: it
turns whatever the browser sends into the stable id that statistics are stored under. Names still come from the player,
so protecting account names, or signing in while the page is open, also needs changes in `net.ts`.

## Statistics

`Store` has two versions: memory and PostgreSQL. With `DATABASE_URL` set, the server creates its tables on start and
records each finished match. If the database cannot be reached when the server starts, statistics stay in memory until the
next restart. If it fails later the game keeps running, but matches that finish meanwhile are not recorded.

## Rendering

- Textures are generated and indirect light is computed per vertex in web workers while the map loads. Sunlight and
  shadows are real-time.
- Map geometry is merged by material, so the number of draw calls does not grow with the number of objects.
- The first-person weapon is a second scene drawn on top, so it never sinks into walls.
- Smoke is ray-marched, equally thick on every quality setting. Nobody sees through it by turning the graphics down.
- The number of lights never changes during a match, because that would rebuild every shader.

## Keys

`apps/client/src/state/binds.ts` lists every action and its default keys. A binding is a physical key, a mouse button or a
wheel direction. Prompts and menus ask it for the key to show, so none is written into the interface.
## Tests

| Command | What it checks |
| --- | --- |
| `npm test` | Movement, collision, maps, rules, combat, every mode, grenades and powers, Impostor secrets, random play in every mode and map, sessions over real sockets, both stores, prediction, keys, every sound |
| `npm run test:e2e` | Full matches between separate Chrome sessions on a production build |
| `npm run test:load` | Server time and bandwidth with full rooms |
