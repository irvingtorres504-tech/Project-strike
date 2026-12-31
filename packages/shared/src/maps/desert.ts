import { MapBuilder, spawnRow, type MapDef } from './builder.ts';

/**
 * DESERT FACILITY
 *
 *   +------------------------+----------+---------+
 *   |  convoy road           | radar (A)| north   |
 *   +------+---------+-------+----------+  gate   |
 *   | west | mid yard|  HQ   |motor pool| defend. |
 *   | gate | ====tunnel====  |          |         |
 *   +------+---------+-------+----------+---------+
 *   |  supply road           | hangar(B)| south   |
 *   +------------------------+----------+---------+
 *   west: attackers                     east: defenders
 */
export function desert(): MapDef {
  const m = new MapBuilder();
  const HX = 38, HZ = 30;
  const DEEP = -3.2;

  /* ---------------- Ground, with real trenches for the tunnel ---------------- */
  const main = { x0: -22, z0: 9, x1: 2, z1: 12.4 };
  const branch = { x0: -11.6, z0: -6, x1: -8.4, z1: 9 };
  m.floor(-HX - 1, -HZ - 1, HX + 1, HZ + 1, -4, 0, 'sand', 'concrete', [main, branch]);
  m.box(main.x0, -4, main.z0, main.x1, DEEP, main.z1, 'concrete');
  m.box(branch.x0, -4, branch.z0, branch.x1, DEEP, branch.z1, 'concrete');
  // Tunnel roof: the open ends are the stairwells.
  m.box(-16, -0.4, main.z0, -4, 0, main.z1, 'concrete');
  m.box(branch.x0, -0.4, 0, branch.x1, 0, branch.z1, 'concrete');
  m.stairs('x', -22, -16, main.z0, main.z1, 0, DEEP, 'concrete');
  m.stairs('x', -4, 2, main.z0, main.z1, DEEP, 0, 'concrete');
  m.stairs('z', 0, -6, branch.x0, branch.x1, DEEP, 0, 'concrete');
  m.crate(-14.6, 9.7, 1.1, DEEP);
  m.barrel(-5.2, 12, 'containerBlue', DEEP);
  m.barrel(-5.9, 12.05, 'rust', DEEP);
  m.lamp(-13, -0.42, 10.7, 6, [1, 0.72, 0.42]);
  m.lamp(-6.6, -0.42, 10.7, 6, [1, 0.72, 0.42]);
  m.lamp(-10, -0.42, 5, 5, [1, 0.72, 0.42]);
  m.pipe(-16, -0.75, 9.15, -4, -0.75, 9.15, 0.08);
  m.pipe(-16, -0.75, 12.25, -4, -0.75, 12.25, 0.11, 'steel');
  m.rail(-21.9, 8.85, -16, 8.85, 0);
  m.rail(-21.9, 12.55, -16, 12.55, 0);
  m.rail(-15.9, 9, -15.9, 12.4, 0);
  m.rail(-4, 8.85, 1.9, 8.85, 0);
  m.rail(-4, 12.55, 1.9, 12.55, 0);
  m.rail(-4.1, 9, -4.1, 12.4, 0);

  m.perimeter(HX, HZ, 6.5, 'sandstone');

  /* ---------------- West gate: attacker spawn ---------------- */
  m.wallX(-12, -38, -28, 4.4, 'plaster', [{ a: -35.4, b: -31, top: 3.6 }]);
  m.wallZ(-28, -12, 14, 4.4, 'plaster', [{ a: -4, b: 1, top: 3.6 }]);
  m.wallX(14, -38, -14, 4.4, 'plaster', [{ a: -35.4, b: -31, top: 3.6 }, { a: -26, b: -23, top: 3 }]);
  m.truck(-34.8, -7.6, 'x', 'sand', 1);
  m.sandbags(-31.6, 5.4, -29.4, 6.2);
  m.crate(-37, 8.4, 1.2);
  m.crate(-37, 9.7, 1.0);
  m.barrel(-29, -10.8, 'olive');
  m.barrel(-29.7, -11, 'olive');
  m.tarp(-37.9, 1, -33, 6.4, 3);
  m.lamp(-28.4, 4, 4, 6);
  m.sign(-28.23, 3.4, 7, 'w', 'WEST GATE', 0.8);

  /* ---------------- Convoy road: the long route to A ---------------- */
  m.wallX(-12, -28, -14, 4.4, 'plaster', [{ a: -22.4, b: -19, top: 3.2 }]);
  m.wallZ(-14, -12, -10, 4.2, 'plaster');
  m.wallZ(2, -30, -10, 4.6, 'sandstone', [{ a: -26.4, b: -20.8, top: 4 }]);
  m.truck(-19, -21.4, 'x', 'rust', -1);
  m.container(-28.4, -26.6, 'x', 'containerYellow');
  m.sandbags(-9.4, -26.6, -8.6, -22.8);
  m.sandbags(-13, -17.6, -10.4, -16.8);
  m.crate(-1, -28.6, 1.2);
  m.crate(-2.4, -28.7, 1.0);
  m.crate(-26.6, -14, 1.2);
  m.rock(-35.6, -27.2, 1.7, 2.6, 3);
  m.rock(-14.4, -28.4, 1.2, 1.5, 5);
  m.rock(-5.8, -13.2, 0.9, 1.2, 8);
  m.barrier(-5, -20.4, 'z');
  m.sign(1.77, 3.6, -18.4, 'w', 'RADAR', 1.0, 'hazard');

  /* ---------------- HQ: two storeys of angles in the middle ---------------- */
  const Q = 4;
  m.wallZ(-14, -10, 4, Q, 'plasterDark', [{ a: 0.4, b: 3, top: 2.6 }, { a: -7.4, b: -5, bottom: 1.2, top: 2.5 }]);
  m.wallX(-10, -14, 2, Q, 'plasterDark', [{ a: -4.4, b: -1.6, top: 2.6 }, { a: -12.6, b: -10, bottom: 1.2, top: 2.5 }]);
  m.wallZ(2, -10, 4, Q, 'plasterDark', [{ a: -9.4, b: -6.8, top: 2.6 }]);
  m.wallX(4, -14, 2, Q, 'plasterDark', [{ a: -7.6, b: -5, top: 2.6 }, { a: -3, b: -0.4, bottom: 1.2, top: 2.5 }]);
  m.wallZ(-5, -6, 4, Q, 'plasterDark', [{ a: -1.4, b: 1.4, top: 2.6 }]);
  m.box(-14.3, Q, -10.3, 2.3, Q + 0.3, 4.3, 'concrete');
  // Stairwell guard rails around the tunnel exit.
  m.rail(-11.65, -5.9, -11.65, 0.05, 0);
  m.rail(-8.35, -5.9, -8.35, 0.05, 0);
  m.rail(-11.6, 0.05, -8.4, 0.05, 0);
  m.box(-13.7, 0, -4.4, -12.7, 1, -1.2, 'wood');
  m.rack(-7.6, 3, -5.4 - 2, 3.7, 2);
  m.box(-3.6, 0, -4.2, -0.6, 0.85, -2.6, 'wood');
  m.crate(1, 3, 1.1);
  m.crate(0.9, -4.9, 1.0);
  m.lamp(-10, 3.8, -8, 6, [1, 0.9, 0.74]);
  m.lamp(-10.4, 3.8, 2, 6, [1, 0.9, 0.74]);
  m.lamp(-1.6, 3.8, -0.6, 7, [1, 0.9, 0.74]);
  m.lamp(-2, 3.8, -8, 6, [1, 0.9, 0.74]);
  m.sign(-14.23, 3.2, -2, 'w', 'COMMAND', 0.9, 'dark');
  // External stair to the roof, and parapets with gaps to shoot from.
  m.stairs('z', 4.2, -3.4, 2.2, 4.2, 0, 4.3, 'concrete');
  m.box(2.2, 0, -5.6, 4.2, 4.3, -3.4, 'concrete');
  m.rail(4.15, -5.5, 4.15, -3.4, 4.3);
  m.rail(2.3, -5.55, 4.15, -5.55, 4.3);
  const P = Q + 0.3;
  m.wallX(-10.1, -14.1, -8, 0.95, 'plasterDark', [], P);
  m.wallX(-10.1, -5.4, 2.1, 0.95, 'plasterDark', [], P);
  m.wallZ(-14.1, -10.1, 4.1, 0.95, 'plasterDark', [], P);
  m.wallX(4.1, -14.1, 1.9, 0.95, 'plasterDark', [], P);
  m.wallZ(2.1, -10.1, -5.4, 0.95, 'plasterDark', [], P);
  m.box(-6.4, P, -4.6, -3.8, P + 1.3, -2.2, 'steel');
  m.tank(-11.6, 1.2, 1.1, 1.9, 'olive', P);

  /* ---------------- Mid yard ---------------- */
  m.container(-23.4, -7.2, 'z', 'olive');
  m.sandbags(-20.4, -1.6, -17.6, -0.8);
  m.crate(-26.6, 6.6, 1.2);
  m.crate(-26.6, 5.3, 1.0);
  m.crate(-15.2, -8.6, 1.1);
  m.barrier(-19.4, 5.4, 'x');
  m.barrel(-15, 6.2, 'olive');
  m.wallZ(-14, 4, 14, 4.2, 'plaster', [{ a: 5, b: 8, top: 3 }]);
  m.wallX(14, -14, 4, 4.4, 'plaster', [{ a: -11, b: -8.2, top: 3 }]);
  m.crate(-7, 5.2, 1.1);
  m.crate(-12.8, 13, 1.0);
  m.lamp(-14.4, 3.8, 9.8, 6);

  /* ---------------- Site A: radar pad ---------------- */
  m.wallZ(22, -30, -12, 4.6, 'sandstone', [{ a: -20.6, b: -16.2, top: 3.8 }]);
  m.wallX(-12, 2, 22, 4.6, 'sandstone', [{ a: 4.6, b: 7.8, top: 3.4 }, { a: 16, b: 19, top: 3.4 }]);
  m.box(6, 0, -25, 16, 0.3, -15.6, 'concrete', { side: 'hazard' });
  m.dish(11.4, -22.6, 0.3);
  m.crate(9, -18.6, 1.3, 0.3);
  m.crate(10.4, -18.5, 1.1, 0.3);
  m.crate(9.4, -18.6, 0.9, 1.6);
  m.box(17.6, 0, -23.4, 20, 1.9, -20.6, 'olive');
  m.box(17.9, 1.9, -23, 19.7, 2.3, -21, 'steel');
  m.sandbags(13.2, -16.6, 15.6, -15.8, 1.3);
  m.container(7.4, -28.4, 'x', 'olive');
  m.sandbags(3.6, -15.2, 5.6, -14.4);
  m.crate(20.8, -13.4, 1.2);
  m.crate(20.8, -28.6, 1.2);
  m.barrel(16.8, -28.8, 'rust');
  m.barrel(17.4, -28.6, 'rust');
  m.sign(11, 0.31, -20.4, 'up', 'A', 3.6, 'paint');
  m.sign(12, 3.8, -11.77, 's', 'SITE A', 1.0, 'hazard');
  m.lamp(21.6, 4.4, -14, 7);
  m.lamp(2.4, 4.4, -28.6, 7);

  /* ---------------- Motor pool: between HQ and the defenders ---------------- */
  m.wallZ(26, -12, 13, 4.4, 'plaster', [{ a: -9, b: -5, top: 3.6 }, { a: 3, b: 8, top: 3.6 }]);
  m.truck(13.6, -6.2, 'z', 'olive', 1);
  m.truck(19.4, 5.4, 'x', 'sand', -1);
  m.sandbags(8, 2, 8.8, 5.4);
  m.crate(22.6, -8.6, 1.2);
  m.crate(23.8, -8.4, 1.0);
  m.barrier(8, -3.4, 'z');
  m.barrel(24.9, 1.4, 'rust');
  m.barrel(24.9, 0.7, 'olive');
  m.tarp(16, -11.8, 25.6, -7, 3.2);
  m.crate(12, 11.4, 1.2);
  m.crate(10.6, 11.5, 1.0);
  m.barrier(21, -1.6, 'x');
  m.lamp(25.6, 4, -2, 7);
  m.sign(25.77, 3.4, 0.6, 'w', 'MOTOR POOL', 0.85);

  /* ---------------- Site B: hangar ---------------- */
  const G = 7;
  m.wallZ(4, 14, 29.6, G, 'corrugated', [{ a: 19.4, b: 25.4, top: 4.4 }]);
  m.wallX(14, 4, 26, G, 'corrugated', [{ a: 6, b: 9, top: 3 }, { a: 20, b: 23, top: 3 }]);
  m.wallZ(26, 14, 29.6, G, 'corrugated', [{ a: 16.6, b: 19.8, top: 3 }]);
  m.wallX(29.6, 4, 26, G, 'corrugated');
  m.box(3.6, G, 13.6, 26.4, G + 0.3, 30, 'steel');
  m.box(4.2, 0, 14.2, 25.8, 0.02, 29.4, 'concrete');
  m.box(3.8, 0, 19.4, 4.2, 0.02, 25.4, 'hazard');
  m.drone(14.6, 21);
  m.crate(7, 17.6, 1.3);
  m.crate(8.4, 17.7, 1.1);
  m.crate(7.6, 17.6, 1.0, 1.3);
  m.crate(10, 27.6, 1.2);
  m.crate(11.4, 27.8, 1.1);
  m.barrel(24.9, 22.6, 'containerBlue');
  m.barrel(24.9, 21.9, 'olive');
  m.rack(16.5, 14.4, 19, 15.2, 2.6);
  m.box(17.4, 2.8, 25.6, 25.8, 3, 29.4, 'grate', { side: 'hazard' });
  m.stairs('x', 12, 17.4, 27.8, 29.4, 0, 3, 'grate');
  m.rail(17.45, 25.65, 25.7, 25.65, 3);
  m.rail(17.45, 25.65, 17.45, 27.6, 3);
  m.box(17.5, 0, 25.7, 17.74, 2.8, 25.94, 'steel');
  m.box(25.4, 0, 25.7, 25.64, 2.8, 25.94, 'steel');
  m.crate(20.6, 28.2, 1.0, 3);
  for (const x of [8, 15, 22]) {
    m.lamp(x, 6.6, 18, 15);
    m.lamp(x, 6.6, 25, 15);
    m.box(x - 0.1, 6.6, 14.2, x + 0.1, 6.85, 29.4, 'steel');
  }
  m.sign(14.6, 0.03, 24.4, 'up', 'B', 3.4, 'paint');
  m.sign(3.77, 5.6, 22.4, 'w', 'HANGAR 2', 1.3);
  m.sign(7.5, 3.9, 13.77, 'n', 'SITE B', 0.9, 'hazard');

  /* ---------------- Supply road: the long route to B ---------------- */
  const S = 3.6;
  m.wallX(20, -21, -12, S, 'plasterDark', [{ a: -17.6, b: -15.2, bottom: 1.2, top: 2.5 }]);
  m.wallZ(-21, 20, 30, S, 'plasterDark', [{ a: 22.4, b: 25, top: 2.6 }]);
  m.wallZ(-12, 20, 30, S, 'plasterDark', [{ a: 25.6, b: 28.2, top: 2.6 }, { a: 21.4, b: 23.6, bottom: 1.2, top: 2.5 }]);
  m.box(-21.3, S, 19.7, -11.7, S + 0.3, 30, 'concrete');
  m.box(-18.4, 0, 26.6, -16.4, 0.85, 28.6, 'wood');
  m.rack(-20.7, 26.2, -20.1, 29, 2);
  m.lamp(-16.4, 3.4, 25, 7, [1, 0.9, 0.74]);
  m.tank(-28.4, 24.6, 1.8, 3.4, 'rust');
  m.tank(-28.4, 20.4, 1.8, 3.4, 'rust');
  m.pipe(-28.4, 3.5, 20.4, -28.4, 3.5, 24.6, 0.12, 'steel');
  m.crate(-36.8, 28.6, 1.2);
  m.rock(-35.8, 21, 1.5, 2.2, 11);
  m.sandbags(-4.6, 19.6, -3.8, 23.4);
  m.container(-5.6, 28.2, 'x', 'containerGreen');
  m.barrier(-9.4, 17.8, 'x');
  m.crate(2.6, 15.4, 1.2);
  m.truck(-18, 17.2, 'x', 'olive', 1);
  m.lamp(-12.4, 3.4, 21, 5);

  /* ---------------- East gate: defender spawn ---------------- */
  m.wallX(-12, 22, 38, 4.4, 'plaster', [{ a: 29, b: 33.4, top: 3.6 }]);
  m.wallX(14, 26, 38, 4.4, 'plaster', [{ a: 30, b: 34.4, top: 3.6 }]);
  m.wallZ(26, 13, 14, 4.4, 'plaster');
  m.truck(35.2, 10.4, 'x', 'sand', -1);
  m.sandbags(28.6, -2.4, 29.4, 0.8);
  m.crate(37, -10.6, 1.2);
  m.crate(35.7, -10.8, 1.0);
  m.tarp(32, -4, 37.9, 1, 3);
  m.lamp(26.4, 4, 1, 6);
  m.container(35.8, -22, 'z', 'containerYellow');
  m.crate(27, -28.4, 1.2);
  m.rock(24.6, -13.8, 1, 1.4, 14);
  m.barrier(28.4, -18, 'z');
  m.crate(36.6, 24, 1.2);
  m.container(33, 28.2, 'x', 'olive');
  m.barrier(29.4, 21, 'z');
  m.barrel(27.2, 15.4, 'rust');
  m.sign(31.2, 4, -12.23, 'n', 'NORTH ROAD', 0.7);

  /* ---------------- Dunes and outposts beyond the walls ---------------- */
  m.backdrop(-52, 0, -44, 26, 5, 18, 'sandstone');
  m.backdrop(-6, 0, -50, 44, 8, 16, 'sandstone');
  m.backdrop(-14, 8, -52, 18, 5, 10, 'sandstone');
  m.backdrop(44, 0, -46, 24, 11, 20, 'sandstone');
  m.backdrop(58, 0, 8, 18, 7, 40, 'sandstone');
  m.backdrop(30, 0, 48, 36, 6, 14, 'sandstone');
  m.backdrop(-34, 0, 50, 40, 9, 16, 'sandstone');
  m.backdrop(-58, 0, 6, 18, 8, 30, 'sandstone');
  m.backdrop(46, 0, 22, 4, 15, 4, 'plaster');
  m.backdrop(46, 15, 22, 6, 2.6, 6, 'plasterDark');
  m.backdrop(-46, 0, -20, 4, 13, 4, 'plaster');
  m.backdrop(-46, 13, -20, 6, 2.6, 6, 'plasterDark');

  return {
    id: 'desert',
    name: 'Desert Facility',
    tagline: 'A listening post that stopped answering three days ago.',
    size: { x: HX, z: HZ },
    boxes: m.boxes, props: m.props, lights: m.lights,
    spawns: {
      attackers: spawnRow(-4.4, 4, [0, 0], 5, 0).map((s, i) => ({ x: i < 5 ? -32.4 : -35.6, y: 0, z: s.x + (i < 5 ? -1 : -0.4), yaw: -Math.PI / 2 })),
      defenders: spawnRow(-4.4, 5, [0, 0], 5, 0).map((s, i) => ({ x: i < 5 ? 31.4 : 34.8, y: 0, z: s.x + 1.4, yaw: Math.PI / 2 })),
      deathmatch: [
        { x: -33, y: 0, z: -2, yaw: -Math.PI / 2 }, { x: -33, y: 0, z: -18, yaw: -Math.PI / 2 }, { x: -24, y: 0, z: -18, yaw: -Math.PI / 2 },
        { x: -3, y: 0, z: -16, yaw: Math.PI / 2 }, { x: 4, y: 0, z: -26.4, yaw: Math.PI }, { x: 19, y: 0, z: -26, yaw: Math.PI / 2 },
        { x: 32, y: 0, z: -26, yaw: Math.PI / 2 }, { x: 33, y: 0, z: 4, yaw: Math.PI / 2 }, { x: 28.4, y: 0, z: 26, yaw: Math.PI / 2 },
        { x: 23.6, y: 0.02, z: 16, yaw: Math.PI / 2 }, { x: 6, y: 0.02, z: 27, yaw: 0 }, { x: -2, y: 0, z: 25, yaw: Math.PI / 2 },
        { x: -19, y: 0, z: 21.6, yaw: Math.PI }, { x: -33, y: 0, z: 25, yaw: 0 }, { x: -26, y: 0, z: 10.6, yaw: 0 },
        { x: -17, y: 0, z: -9.6, yaw: Math.PI }, { x: -12.6, y: 0, z: -8.6, yaw: -Math.PI / 2 }, { x: 0.4, y: 0, z: 0, yaw: Math.PI / 2 },
        { x: 6, y: 0, z: 8, yaw: -Math.PI / 2 }, { x: 23.4, y: 0, z: 10.6, yaw: Math.PI / 2 }, { x: -10, y: DEEP, z: 10.8, yaw: 0 },
      ],
    },
    sites: {
      A: { x0: 6, z0: -25, x1: 16, z1: -15.6, y0: -0.5, y1: 3 },
      B: { x0: 9.6, z0: 16.6, x1: 19.6, z1: 25.4, y0: -0.5, y1: 2.5 },
    },
    hotspots: [
      { name: 'Motor Pool', x0: 7, z0: -3, x1: 17, z1: 7, y0: -0.5, y1: 2.8 },
      { name: 'Convoy Road', x0: -14, z0: -26, x1: -4, z1: -16.4, y0: -0.5, y1: 2.5 },
      { name: 'Hangar', x0: 9.6, z0: 16.6, x1: 19.6, z1: 25.4, y0: -0.5, y1: 2.5 },
      { name: 'Mid Yard', x0: -25.6, z0: -4.6, x1: -15.6, z1: 5, y0: -0.5, y1: 2.5 },
      { name: 'Radar Pad', x0: 6, z0: -25, x1: 16, z1: -15.6, y0: -0.5, y1: 3 },
    ],
    crates: [
      { x: -31, y: 0, z: -19 }, { x: -9, y: 0, z: -14.6 }, { x: 4, y: 0, z: -23 }
, { x: 31, y: 0, z: -19 },
      { x: 20.4, y: 0, z: 1.6 }, { x: 31.6, y: 0, z: 22 }, { x: -20, y: 0, z: 2.4 }
, { x: -33, y: 0, z: 25 },
    ],

    areas: [
      { name: 'Bombsite A', x0: 6, z0: -25, x1: 16, z1: -15.6 },
      { name: 'Bombsite B', x0: 9.6, z0: 16.6, x1: 19.6, z1: 25.4 },
      { name: 'Radar Pad', x0: 2, z0: -30, x1: 22, z1: -12 },
      { name: 'Hangar', x0: 4, z0: 14, x1: 26, z1: 30 },
      { name: 'Convoy Road', x0: -38, z0: -30, x1: 2, z1: -12 },
      { name: 'Command Post', x0: -14, z0: -12, x1: 2, z1: 4 },
      { name: 'Back Court', x0: -14, z0: 4, x1: 4, z1: 14 },
      { name: 'Mid Yard', x0: -28, z0: -12, x1: -14, z1: 14 },
      { name: 'West Gate', x0: -38, z0: -12, x1: -28, z1: 14 },
      { name: 'Supply Road', x0: -38, z0: 14, x1: 4, z1: 30 },
      { name: 'Motor Pool', x0: 2, z0: -12, x1: 26, z1: 14 },
      { name: 'East Gate', x0: 26, z0: -12, x1: 38, z1: 14 },
      { name: 'North Road', x0: 22, z0: -30, x1: 38, z1: -12 },
      { name: 'South Road', x0: 26, z0: 14, x1: 38, z1: 30 },
    ],
    sky: {
      sun: [0.5, 0.78, 0.38],
      sunColor: '#fff0d2', sunIntensity: 3.9,
      zenith: '#3f86c9', horizon: '#e9d9b8', ground: '#a68a62',
      ambient: '#bcd3ec', ambientIntensity: 1.0,
      fog: '#dccaa6', fogDensity: 0.0052,
      exposure: 0.92,
    },
    flyover: [
      { from: [-36, 4.4, -28], to: [-22, 3.6, -15], look: [-4, 1.6, -22] },
      { from: [20, 5.4, -14], to: [4, 5, -27.6], look: [11, 1.4, -21] },
      { from: [-26, 5, 12], to: [-18, 5.6, -8], look: [-8, 2, -2] },
      { from: [24.6, 5, 16], to: [6, 4.6, 16], look: [14.6, 1, 22] },
    ],
  };
}
