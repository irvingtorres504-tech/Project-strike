# Replacing models, sounds and maps

## Weapon models

Built-in models are assembled in `apps/client/src/render/weapons.ts`. To use a professional `.glb` instead:

1. Put the file in `apps/client/public/models/`, for example `rifle.glb`.
2. Add an entry in `apps/client/src/render/customModels.ts`:

```ts
export const CUSTOM_WEAPONS: Partial<Record<WeaponId, CustomWeapon>> = {
  rifle: {
    url: '/models/rifle.glb',
    scale: 1,
    rotation: [0, Math.PI, 0],
    offset: [0, 0, 0],
    muzzle: [0, 0.046, -0.7],
    sightY: 0.129,
    magNode: 'Magazine',
    actionNode: 'Bolt',
  },
};
```

What the game expects after `scale`, `rotation` and `offset` are applied:

- Units are metres. The barrel points along **-Z** and up is **+Y**.
- The origin is where the top of the grip meets the receiver.
- `muzzle` is the end of the barrel. Flashes and tracers start there.
- `sightY` is the height of the sight line. Aiming down sights moves it to the centre of the screen.
- `gripR` and `gripL` move the hands if they do not meet the new model. Both are optional.
- `magNode` and `actionNode` name the parts that reloading and firing should move, exactly as in your modelling tool.
  Both are optional. A bone works too. On the revolver they are the cylinder and the hammer.

The same model is used in first person, in other players' hands and in the world. If the file fails to load, the
game logs a warning and keeps the built-in model. The pictures in the menus always show the built-in one.

Draco or KTX2 compression is not set up. Export plain `.glb` files, and keep each one under about 2 MB.

## Balance

Every number that affects play is in `packages/shared/src/weapons.ts`, `powers.ts` and `constants.ts`. The server and the client
both read them, so a change in one place applies to both. Rebuild and redeploy after changing them.

## Sounds

`apps/client/src/audio/synth.ts` maps a name to a function that returns samples. To use a recording, decode it to a
mono `Float32Array` at 44.1 kHz and return that under the same name.

## Maps

A map is a TypeScript file in `packages/shared/src/maps/` that uses `MapBuilder`. The same boxes drive collision,
bullets, lighting and the radar, so they cannot disagree. A new map needs:

1. A file that returns a `MapDef`: boxes, props, lamps, spawns, two sites, Hotspot zones, places for supply crates, named
   areas, sky and menu camera moves.
2. An id in `MapId` (`constants.ts`) and entries in `maps/index.ts`.

`packages/shared/test/maps.test.ts` then checks it: spawns must be free, every area reachable on foot, both sites big
enough to plant in, zones reachable from both sides, crate spots open to the sky, and the two teams must not see each
other at spawn.
