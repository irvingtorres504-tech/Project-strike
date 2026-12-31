# Project Strike

A tactical multiplayer shooter that runs in the browser. Two to ten players, no installation, no accounts.
Create a room, send the link, play.

- **Four modes.** Classic Bomb, Hotspot, Impostor and Deathmatch.
- **Three maps.** Industrial District, Desert Facility and Downtown Heights, a city with eleven buildings, long streets
  and reachable roofs for snipers.
- **Eleven weapons.** Seven primaries, three sidearms and a knife. Dropped guns can be picked up by anyone.
- **Grenades, streak abilities and supply crates** in every mode.
- **Every key can be changed**, mouse buttons and wheel included.
- **Public and private rooms**, five-letter codes, invite links and a room browser.
- **The server decides everything**: movement, hits, ammunition, rounds and scores. There are no bots.

All models, textures, maps and sounds were made for this project. See [assets/README.md](assets/README.md).

## Run it on your computer

You need [Node.js](https://nodejs.org) 22.12 or newer (22, 24 or 26) and a desktop browser with WebGL 2.

```
npm install
npm run dev
```

Open http://localhost:5173. To try it alone, open a second window and join with the code.

To run it the way it runs when deployed:

```
npm run build
npm start
```

Open http://localhost:3001.

**Friends on the same network** can join a server started with `npm start` at `http://YOUR-IP:3001`, if your
firewall allows that port. For friends elsewhere, deploy it.

## Controls

These are the defaults. **Settings > Controls** changes all of them except Esc. It opens from the main menu, the lobby and
the pause menu, gives every action a second key, and can turn sprint and crouch into toggles.

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| W A S D | Move | R | Reload |
| Mouse | Aim | 1 2 3 | Primary, sidearm, knife |
| Left click | Fire | Q, wheel | Last weapon, next or previous |
| Right click | Aim down sights | E | Use: pick up, open a crate, plant, defuse, identify a body |
| Space | Jump | G | Drop the charge, or the gun in hand |
| Shift | Sprint | F | Throw a grenade |
| C | Crouch | T | Change grenade |
| V | Walk quietly | X | Streak ability |
| Tab | Scoreboard | Z | Crate power |
| Esc | Pause | B | Choose weapons and ability |

## Modes

- **Classic Bomb.** Attackers plant the charge at A or B, defenders stop them. One life per round.
- **Hotspot.** Two teams fight over one zone. Holding it alone scores a point per second, and it moves every minute.
- **Impostor.** Three players or more, all dressed in different colours. Some are secretly impostors and have to kill
  everybody else before they are found out. Deaths are not announced: somebody has to find the body. With five or more
  players one of the innocents is a detective, who learns how each body died.
- **Deathmatch.** Everyone for themselves, with respawns.

## Grenades, abilities and crates

- **Grenades.** Everyone spawns with a frag, a flashbang and a smoke grenade.
- **Streak ability.** Three kills charge the ability picked in the menu: Overdrive, Aegis, Recon Sweep, Airstrike, Blink
  or Phantom. In modes with respawns, dying before it is full starts the count again. A full charge is kept.
- **Supply crates.** They come down by parachute during the match, marked on the radar and on the screen. Whoever opens one
  gets a power at random: Slipstream, Updraft, Mend, Eclipse, Ember or Sonar.

## Deploy to Render

1. Create an empty repository on GitHub and push this folder to it:

   ```
   git remote add origin https://github.com/YOUR-USER/project-strike.git
   git push -u origin main
   ```

   If you got the project without its git history, such as from a ZIP file, run `git init -b main`, `git add .` and
   `git commit -m "Project Strike"` first. If you cloned it from someone else, use `git remote set-url origin …` instead
   of `git remote add origin …`.

2. In the [Render dashboard](https://dashboard.render.com) choose **New > Blueprint** and pick the repository.
   Render reads [render.yaml](render.yaml), builds the game and starts it. Nothing else is required.
3. Open the `https://….onrender.com` address and share it.

Before the first deploy, set `region` in `render.yaml` to the one closest to your players. It affects how the game
feels more than anything else, and Render does not let you change it later.

The blueprint uses the free plan. It sleeps after 15 minutes without traffic and takes about a minute to wake up, and
it has a tenth of a CPU, which may not keep up with full rooms. If shots or movement feel uneven, change `plan`.

Every deploy or restart ends the matches in progress.

## Settings

Nothing has to be set to play. [.env.example](.env.example) lists every variable.

| Variable | Needed | What it does |
| --- | --- | --- |
| `NODE_ENV` | On a host | `production` |
| `AUTH_SECRET` | On a host | Signs guest profiles. `render.yaml` generates it |
| `PORT` | No | Port to listen on. Hosts set it. Default 3001 |
| `DATABASE_URL` | No | PostgreSQL, so statistics survive restarts. Tables are created on start |
| `CLIENT_ORIGIN` | No | Allowed origins, only if the client is hosted on another domain |
| `VITE_SERVER_URL` | No | Server address, only if the client is hosted on another domain. Read during the build |
| `MAX_ROOMS` | No | Default 40 |

A database that signs its own certificates needs `?sslmode=verify-full&sslrootcert=/path/to/ca.pem` at the end of
`DATABASE_URL`, or `?sslmode=require&uselibpqcompat=true` to encrypt without checking who answers.

`GET /healthz` reports status, rooms, players, `store` (`postgres` or `memory`, so you can tell whether the database is
in use) and `tickMs`, the server's work per tick. That one must stay well under 16.7.

## Tests

```
npm run typecheck
npm test
npm run test:e2e
npm run test:load
```

`test:e2e` needs Chrome or Edge. It plays full matches between separate browser sessions: joining by link, by code and
from the list, movement, damage, kills, planting, defusing, scores, reloading the page, losing the connection, changing
the map in the middle of a match, Hotspot with a gun changing hands, grenades, a charged ability and a crate, a whole
Impostor round, and reassigning keys. It takes about three minutes. At most five players run at once; `E2E_PLAYERS`
changes that. Set `CHROME_PATH` if the browser is not found.

`test:load` measures the server with two full rooms, 20 simulated connections. `npm run test:load -- 4` uses 40. They
exist only in that test.

## Known limits

- **Desktop only.** There are no touch or gamepad controls.
- **The interface is in English.**
- **Wallhacks are possible.** The server prevents speed, damage and ammunition cheats, but it sends every player's
  position to everyone, so a modified client could show enemies through walls. It does not detect aiming aids.
- **One server process.** Matches live in memory. Running several copies would need rooms pinned to a process.
- **Impostor relies on that too.** The server never sends secret roles or who killed whom, but a modified client can see
  the moment somebody disappears.
- **Impostor needs talking.** There is no voice or text chat, so use a call.
- **Not in the game:** an economy and buying phase, shooting through walls, voice or text chat, spectating as a separate
  role.
- **Collision is a custom engine**, not Rapier. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains why.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the server, the client and the network fit together
- [docs/ASSETS.md](docs/ASSETS.md): using professional 3D models, recorded sounds and new maps
