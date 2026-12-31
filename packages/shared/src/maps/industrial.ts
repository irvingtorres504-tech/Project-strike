import { MapBuilder, spawnRow, type MapDef } from './builder.ts';

/**
 * INDUSTRIAL DISTRICT
 *
 *              north: defenders
 *   +-----------+------+-----------------+
 *   |  boiler   | yard |   container     |
 *   |  hall (B) |      |   yard (A)      |
 *   +--+--------+------+--+--------+-----+
 *   |  | office |court|warehouse|dock|long|
 *   |  |        |     |         |    |    |
 *   +--+--------+-----+---------+----+----+
 *              south: attackers
 */
export function industrial(): MapDef {
  const m = new MapBuilder();
  const HX = 36, HZ = 30;

  m.box(-HX - 1, -1, -HZ - 1, HX + 1, 0, HZ + 1, 'asphalt');
  m.perimeter(HX, HZ, 6.5, 'brick');

  /* ---------------- Central warehouse: the middle lane ---------------- */
  const W = 7;
  m.wallX(10, -10, 10, W, 'corrugated', [{ a: -3, b: 3, top: 3.6 }]);
  m.wallX(-12, -10, 10, W, 'corrugated', [{ a: -8.6, b: -5.6, top: 3 }, { a: 1.8, b: 4.6, top: 2.9 }]);
  m.wallZ(-10, -12, 10, W, 'corrugated', [{ a: -3, b: 0, top: 3 }, { a: 4, b: 7, bottom: 1.25, top: 2.7 }]);
  m.wallZ(10, -12, 10, W, 'corrugated', [{ a: -10, b: -6.5, bottom: 4.2, top: 6.4 }, { a: 5.6, b: 8.6, top: 3 }]);
  m.box(-10.4, W, -12.4, 10.4, W + 0.3, 10.4, 'steel');
  // Painted concrete floor, a finger's width above the asphalt.
  m.box(-9.8, 0, -11.8, 9.8, 0.02, 9.8, 'concrete');
  m.box(-3, 0, 9.8, 3, 0.02, 10.2, 'hazard');

  // Catwalk along the east wall, with a firing window over site A.
  m.box(6, 3, -11.8, 9.8, 3.2, -1, 'grate', { side: 'hazard' });
  m.stairs('z', 5, -1, 7.6, 9.8, 0, 3.2, 'grate');
  m.rail(6.05, -11.7, 6.05, -1.05, 3.2);
  m.rail(6.1, -1.05, 7.5, -1.05, 3.2);
  for (const z of [-11.4, -6.4, -1.3]) m.box(6.05, 0, z - 0.12, 6.29, 3, z + 0.12, 'steel');
  m.crate(9.1, -4.4, 1.0, 3.2);

  m.rack(-7, -10.4, -5.8, -4.6);
  m.rack(-2.2, -10.4, -1, -4.2);
  m.rack(-9.6, 2, -8.6, 3.6, 2.4);
  // Stamping press: keeps the two main doors from seeing each other.
  m.box(-2.4, 0, 1.2, 1.4, 2.3, 3.4, 'olive');
  m.box(-1.9, 2.3, 1.5, 0.9, 3.3, 3.1, 'steel');
  m.box(-2.6, 0, 1, 1.6, 0.25, 3.6, 'hazard');
  m.crate(-6.4, 6.4, 1.2);
  m.crate(-5.1, 6.6, 1.0);
  m.crate(-5.9, 6.5, 0.9, 1.2);
  m.crate(3.6, -3.2, 1.2);
  m.crate(3.7, -1.9, 1.0);
  m.barrel(4.6, 6.8, 'containerBlue');
  m.barrel(5.2, 6.4, 'rust');
  for (const z of [-8, -1, 6]) {
    m.lamp(-4, 6.6, z, 16);
    m.lamp(4, 6.6, z, 16);
  }
  for (const z of [-9, -5, -1, 3, 7]) m.box(-9.8, 6.55, z - 0.1, 9.8, 6.85, z + 0.1, 'steel');
  m.pipe(-9.6, 5.6, -11.5, -9.6, 5.6, 9.5, 0.14);
  m.pipe(-9.6, 5.2, -11.5, -9.6, 5.2, 9.5, 0.08, 'steel');
  m.sign(0, 5.2, 10.23, 's', 'WAREHOUSE 04', 1.3);
  m.sign(-7.1, 3.9, -12.23, 'n', 'MID', 1.0, 'dark');

  /* ---------------- Site A: container yard, north-east ---------------- */
  m.wallZ(12, -30, -12, 4.6, 'brick', [{ a: -28, b: -24, top: 3.8 }, { a: -16.8, b: -13.6, top: 3.2 }]);
  m.wallX(-12, 10, 12, 4.6, 'brick');
  m.box(20.5, 0, -21.5, 29.5, 0.02, -12.5, 'concrete');
  m.container(25, -24.2, 'x', 'containerBlue');
  m.container(25.6, -24.2, 'x', 'containerRed', 2.6);
  m.container(32.4, -17.5, 'z', 'containerYellow');
  m.container(18, -10.5, 'z', 'containerGreen');
  m.container(16.4, -21.4, 'z', 'containerRed');
  m.container(33.6, -26, 'z', 'containerGreen');
  m.crate(24.2, -16.4, 1.3);
  m.crate(25.6, -16.5, 1.3);
  m.crate(24.8, -16.4, 1.0, 1.3);
  m.crate(24.9, -15.2, 0.95);
  m.crate(20.9, -20.6, 1.1);
  m.barrel(28.7, -20.6, 'rust');
  m.barrel(29.3, -20.2, 'rust');
  m.barrel(28.9, -19.9, 'containerYellow');
  m.barrier(28, -9, 'x');
  m.barrier(30.6, -9, 'x');
  m.barrier(21.6, -6, 'z');
  m.crate(13.2, -10.8, 1.2);
  m.sign(25, 0.03, -18.6, 'up', 'A', 4.6, 'paint');
  m.sign(12.23, 3, -20.4, 'e', 'SITE A', 1.1, 'hazard');
  m.lamp(12.5, 4.4, -22, 7);
  m.lamp(35.6, 5, -12, 8);

  /* ---------------- Dock and rail yard: routes to A ---------------- */
  m.wallX(-1, 10, 36, 4.6, 'brick', [{ a: 13.4, b: 17, top: 3.2 }, { a: 26.5, b: 31.5, top: 4 }]);
  m.wallZ(22, -1, 30, 4.6, 'brick', [{ a: 8, b: 11.2, top: 3.2 }, { a: 23, b: 28, top: 4 }]);
  m.wallX(20, 10, 22, 4.6, 'brick', [{ a: 14, b: 17, top: 3.2 }]);
  m.wallZ(10, 10, 20, 4.6, 'brick');
  m.box(10.2, 0, 12.6, 13.6, 1.05, 19.6, 'concrete', { side: 'hazard' });
  m.crate(11, 18.6, 1.1, 1.05);
  m.crate(12.2, 18.7, 1.1, 1.05);
  m.crate(14.3, 13.4, 0.55);
  m.truck(18.4, 6.4, 'z', 'containerRed', 1);
  m.crate(12, 1.4, 1.2);
  m.crate(12, 2.7, 1.0);
  m.crate(12, 2, 0.9, 1.2);
  m.barrel(21.2, 14.4, 'containerBlue');
  m.barrel(21.2, 15.1, 'rust');
  m.lamp(10.5, 4.4, 9.6, 7);
  m.lamp(21.5, 4.4, 17, 7);
  m.sign(15.5, 3.9, 20.23, 's', 'DOCK', 1.0, 'dark');

  m.container(34.4, 9, 'z', 'containerBlue');
  m.container(34.4, 9.4, 'z', 'containerYellow', 2.6);
  m.container(26.2, 17, 'x', 'containerGreen');
  m.container(24.2, 4.4, 'z', 'containerRed');
  m.crate(29.6, 6, 1.2);
  m.crate(30.8, 6.2, 1.0);
  m.barrier(31.4, 16, 'x');
  m.barrier(30.4, 1.8, 'x');
  m.barrel(35.2, 20, 'rust');
  m.barrel(35.2, 20.7, 'rust');
  m.crate(29.2, 17.2, 1.1);
  m.lamp(22.5, 4.4, 14, 7);
  m.lamp(35.6, 5, 24, 8);
  // Disused rails running the length of the yard.
  for (const x of [27.6, 29.1]) m.box(x - 0.05, 0, 0.5, x + 0.05, 0.08, 29.8, 'steel');
  m.sign(22.23, 3.2, 20.5, 'e', 'RAIL YARD', 1.1);

  /* ---------------- Site B: boiler hall, north-west ---------------- */
  const H = 6.2;
  m.wallZ(-17, -27, -7, H, 'brick', [{ a: -24.8, b: -21.6, top: 3 }, { a: -12, b: -9, top: 3 }]);
  m.wallX(-7, -36, -17, H, 'brick', [{ a: -31.4, b: -28, top: 3.1 }, { a: -24, b: -20.6, bottom: 1.15, top: 2.7 }]);
  m.wallX(-27, -36, -17, H, 'brick');
  m.box(-36, H, -27.4, -28, H + 0.3, -6.6, 'steel');
  m.box(-24.5, H, -27.4, -16.6, H + 0.3, -6.6, 'steel');
  m.box(-28, H, -27.4, -24.5, H + 0.3, -20, 'steel');
  m.box(-28, H, -13, -24.5, H + 0.3, -6.6, 'steel');
  m.box(-35.9, 0, -26.8, -17.2, 0.02, -7.2, 'tile');
  m.tank(-33, -23.4, 1.7, 4.6, 'rust');
  m.tank(-28.9, -24.4, 1.4, 4.2, 'steel');
  m.pipe(-33, 4.9, -23.4, -28.9, 4.9, -24.4, 0.16);
  m.pipe(-28.9, 5.2, -24.4, -18, 5.2, -24.4, 0.12);
  m.pipe(-33, 5.4, -23.4, -33, 5.4, -8, 0.16);
  m.box(-35.9, 0, -19.4, -32.6, 1.2, -9.4, 'concrete', { side: 'hazard' });
  m.stairs('z', -7.9, -9.4, -35.9, -33.4, 0, 1.2, 'concrete');
  m.rail(-32.65, -19.3, -32.65, -14.4, 1.2);
  m.box(-23.2, 0, -19.4, -20.6, 1.7, -17.6, 'olive');
  m.box(-22.9, 1.7, -19.1, -21.6, 2.1, -17.9, 'steel');
  m.crate(-27.4, -16.6, 1.3);
  m.crate(-26.1, -16.4, 1.1);
  m.crate(-27.1, -16.5, 0.9, 1.3);
  m.crate(-19, -14.6, 1.2);
  m.crate(-19, -15.9, 1.0);
  for (const [x, z] of [[-23.4, -12.6], [-23.4, -22.6], [-30.6, -12.6]] as const) {
    m.box(x - 0.28, 0, z - 0.28, x + 0.28, H, z + 0.28, 'concrete');
  }
  m.barrel(-18, -26, 'containerYellow');
  m.barrel(-18.7, -26.2, 'rust');
  m.lamp(-30.5, 5.8, -17, 14);
  m.lamp(-21, 5.8, -21, 14);
  m.lamp(-21, 5.8, -10.5, 12);
  m.lamp(-31, 5.8, -10, 10);
  m.sign(-26.4, 0.03, -14.4, 'up', 'B', 3.8, 'paint');
  m.sign(-29.7, 3.8, -6.77, 's', 'BOILER HALL', 0.95);
  m.sign(-16.77, 3.7, -23.2, 'e', 'SITE B', 0.9, 'hazard');

  /* ---------------- Offices and west courtyard: routes to B ---------------- */
  const O = 4.2;
  m.wallZ(-31, 2, 18, O, 'plaster', [{ a: 8, b: 10.4, top: 2.6 }]);
  m.wallX(18, -31, -17, O, 'plaster', [{ a: -22, b: -19.4, top: 2.6 }, { a: -29, b: -26, bottom: 1.2, top: 2.6 }]);
  m.wallX(2, -31, -17, O, 'plaster', [{ a: -28.4, b: -25.8, top: 2.6 }]);
  m.wallZ(-17, 2, 18, O, 'plaster', [{ a: 12, b: 14.4, top: 2.6 }, { a: 4.6, b: 7.4, bottom: 1.2, top: 2.6 }]);
  m.wallZ(-24, 2, 18, O, 'plaster', [{ a: 4.6, b: 7, top: 2.6 }]);
  m.wallX(9.6, -24, -17, O, 'plaster', [{ a: -20.8, b: -18.4, top: 2.6 }]);
  m.box(-31.3, O, 1.7, -16.7, O + 0.3, 18.3, 'concrete');
  m.box(-30.8, 0, 2.2, -17.2, 0.02, 17.8, 'tile');
  m.box(-29.8, 0, 12.6, -27, 0.8, 13.8, 'wood');
  m.rack(-24.9, 11, -24.3, 14.6, 2.1);
  m.box(-30.7, 0, 4, -29.9, 1.2, 6.4, 'steel');
  m.box(-22.9, 0, 6.2, -20.8, 0.8, 7.2, 'wood');
  m.crate(-18, 16.8, 1.0);
  m.lamp(-27.5, 3.9, 6, 7, [0.86, 0.93, 1]);
  m.lamp(-27.5, 3.9, 14, 7, [0.86, 0.93, 1]);
  m.lamp(-20.4, 3.9, 5.6, 6, [0.86, 0.93, 1]);
  m.lamp(-20.4, 3.9, 13.6, 6, [0.86, 0.93, 1]);
  m.sign(-20.7, 3.3, 18.23, 's', 'OFFICES', 0.8, 'dark');

  m.wallZ(-17, -7, 2, 4.4, 'brick', [{ a: -4.6, b: -1.4, top: 3.2 }]);
  m.container(-22, -2.6, 'x', 'containerYellow');
  m.crate(-26.6, -5.6, 1.2);
  m.crate(-26.5, -4.3, 1.0);
  m.barrel(-35.2, -5.6, 'containerBlue');
  m.barrel(-35.2, -4.9, 'rust');
  m.container(-34.6, 5.6, 'z', 'containerBlue');
  m.crate(-32, 14.6, 1.2);
  m.barrier(-33.4, 19.6, 'x');
  m.lamp(-31.5, 4, 12, 6);

  m.wallX(-12, -17, -10, 4.4, 'brick', [{ a: -15.6, b: -12.4, top: 3.2 }]);
  m.wallX(18, -17, -10, 4.4, 'brick', [{ a: -15.4, b: -12.2, top: 3.2 }]);
  m.wallZ(-10, 10, 18, 4.4, 'brick');
  m.tank(-11.6, 12.6, 1.1, 3.2, 'steel');
  m.crate(-15.9, 3.4, 1.2);
  m.crate(-15.9, 4.8, 1.2);
  m.crate(-15.9, 4.1, 1.0, 1.2);
  m.barrier(-13.4, -6, 'x');
  m.crate(-11.2, -9.2, 1.1);
  m.lamp(-10.5, 4.6, 1.6, 7);
  m.lamp(-16.5, 4.2, -8, 6);

  m.wallZ(-17, 18, 30, 4.4, 'brick', [{ a: 22, b: 27, top: 3.8 }]);
  m.container(-25, 24.6, 'x', 'containerRed');
  m.crate(-20.6, 21, 1.2);
  m.crate(-29.4, 27.6, 1.1);
  m.barrel(-31.2, 21.2, 'rust');
  m.lamp(-17.5, 4.2, 20, 6);
  m.sign(-17.23, 3.2, 28.6, 'w', 'WEST GATE', 0.75);

  /* ---------------- Spawns ---------------- */
  m.container(0.6, 14.6, 'x', 'containerGreen');
  m.crate(-3.6, 14.4, 1.2);
  m.barrier(6.4, 17, 'x');
  m.truck(-4.6, 21.2, 'x', 'olive', 1);
  m.crate(8.6, 11.4, 1.1);
  m.lamp(-9.5, 4.2, 15, 6);
  m.lamp(9.5, 4.4, 15, 6);

  m.truck(-3, -17.4, 'x', 'olive', -1);
  m.crate(5.4, -15.4, 1.2);
  m.crate(6.7, -15.2, 1.0);
  m.barrier(-12, -19, 'z');
  m.container(-14.8, -27.8, 'x', 'containerBlue');
  m.lamp(11.5, 4.4, -20, 7);
  m.lamp(-16.5, 5, -18, 7);

  /* ---------------- Skyline beyond the walls ---------------- */
  m.backdrop(-52, 0, -40, 22, 16, 16, 'brick');
  m.backdrop(-46, 16, -42, 8, 5, 8, 'brick');
  m.backdrop(-12, 0, -46, 26, 12, 14, 'corrugated');
  m.backdrop(26, 0, -48, 30, 19, 16, 'concrete');
  m.backdrop(56, 0, -14, 18, 13, 34, 'corrugated');
  m.backdrop(54, 0, 28, 20, 22, 18, 'brick');
  m.backdrop(14, 0, 48, 34, 14, 14, 'concrete');
  m.backdrop(-28, 0, 50, 26, 17, 16, 'corrugated');
  m.backdrop(-56, 0, 10, 18, 12, 36, 'concrete');
  m.props.push({ kind: 'stack', x: -44, z: -44, r: 1.7, h: 34 }, { kind: 'stack', x: 36, z: -46, r: 2.1, h: 40 },
    { kind: 'stack', x: 42, z: -44, r: 1.5, h: 32 });

  return {
    id: 'industrial',
    name: 'Industrial District',
    tagline: 'A freight yard and a warehouse nobody owns any more.',
    size: { x: HX, z: HZ },
    boxes: m.boxes, props: m.props, lights: m.lights,
    spawns: {
      attackers: spawnRow(-6, 8, [24.6, 27.4], 5, 0),
      defenders: spawnRow(-9, 8, [-22.4, -26.4], 5, Math.PI),
      deathmatch: [
        { x: 0, y: 0, z: 26, yaw: 0 }, { x: 8, y: 0, z: -26, yaw: Math.PI }, { x: -12, y: 0, z: -23, yaw: Math.PI },
        { x: 30, y: 0, z: 27, yaw: 0 }, { x: 33, y: 0, z: -4, yaw: Math.PI / 2 }, { x: 34, y: 0, z: -22, yaw: Math.PI / 2 },
        { x: 14, y: 0, z: -27, yaw: -Math.PI / 2 }, { x: 12.4, y: 0, z: 6, yaw: -Math.PI / 2 }, { x: 19, y: 0, z: 17, yaw: Math.PI / 2 },
        { x: -14, y: 0, z: 15.6, yaw: 0 }, { x: -12.4, y: 0, z: -10.4, yaw: Math.PI }, { x: -20, y: 0, z: 27, yaw: 0 },
        { x: -34, y: 0, z: 26, yaw: 0 }, { x: -34, y: 0, z: 0, yaw: -Math.PI / 2 }, { x: -28, y: 0.02, z: 16, yaw: 0 },
        { x: -20, y: 0.02, z: -8.6, yaw: 0 }, { x: -20, y: 0.02, z: -25, yaw: Math.PI }, { x: 8, y: 3.2, z: -10, yaw: Math.PI },
        { x: -8.4, y: 0.02, z: 8.4, yaw: -Math.PI / 2 }, { x: -20, y: 0.02, z: 3.4, yaw: Math.PI },
      ],
    },
    sites: {
      A: { x0: 20.5, z0: -21.5, x1: 29.5, z1: -12.5, y0: -0.5, y1: 2.5 },
      B: { x0: -31.4, z0: -20.5, x1: -22, z1: -11.5, y0: -0.5, y1: 2.5 },
    },
    hotspots: [
      { name: 'Warehouse', x0: -5, z0: -5, x1: 5, z1: 4, y0: -0.5, y1: 2.8 },
      { name: 'Container Yard', x0: 20.5, z0: -21.5, x1: 29.5, z1: -12.5, y0: -0.5, y1: 2.5 },
      { name: 'Offices', x0: -29.6, z0: 4.6, x1: -18.8, z1: 14.4, y0: -0.5, y1: 2.8 },
      { name: 'Rail Yard', x0: 23.4, z0: 6, x1: 33.2, z1: 15.6, y0: -0.5, y1: 2.5 },
      { name: 'Boiler Hall', x0: -31.4, z0: -20.5, x1: -22, z1: -11.5, y0: -0.5, y1: 2.5 },
    ],
    crates: [
      { x: 30.2, y: 0, z: -22 }
, { x: 19.2, y: 0, z: -26.8 }
, { x: 31.4, y: 0, z: 22 }, { x: 15.6, y: 0, z: 2 },
      { x: -13.4, y: 0, z: 7.6 }, { x: -33.6, y: 0, z: -1.4 }, { x: -33.4, y: 0, z: 23.6 }, { x: -21.4, y: 0, z: 27.6 },
    ],

    areas: [
      { name: 'Bombsite A', x0: 20.5, z0: -21.5, x1: 29.5, z1: -12.5 },
      { name: 'Bombsite B', x0: -31.4, z0: -20.5, x1: -22, z1: -11.5 },
      { name: 'Warehouse', x0: -10, z0: -12, x1: 10, z1: 10 },
      { name: 'Container Yard', x0: 12, z0: -30, x1: 36, z1: -1 },
      { name: 'Loading Dock', x0: 10, z0: -1, x1: 22, z1: 20 },
      { name: 'Rail Yard', x0: 22, z0: -1, x1: 36, z1: 30 },
      { name: 'Container Yard', x0: 10, z0: -12, x1: 12, z1: -1 },
      { name: 'Boiler Hall', x0: -36, z0: -30, x1: -17, z1: -7 },
      { name: 'Offices', x0: -31, z0: 2, x1: -17, z1: 18 },
      { name: 'West Court', x0: -17, z0: -12, x1: -10, z1: 18 },
      { name: 'Alley', x0: -36, z0: -7, x1: -17, z1: 30 },
      { name: 'Defender Yard', x0: -17, z0: -30, x1: 12, z1: -12 },
      { name: 'Attacker Yard', x0: -17, z0: 10, x1: 22, z1: 30 },
    ],
    sky: {
      sun: [-0.62, 0.5, 0.6],
      sunColor: '#ffd3a4', sunIntensity: 3.3,
      zenith: '#48617c', horizon: '#c9b096', ground: '#4d4a47',
      ambient: '#b3c4d8', ambientIntensity: 1.35,
      fog: '#a99c8f', fogDensity: 0.0075,
      exposure: 1.02,
    },
    flyover: [
      { from: [-3, 5.6, 28], to: [5, 5.2, 21], look: [1, 2.4, 0] },
      { from: [34, 5.2, -6], to: [19, 4.2, -27], look: [24, 1, -17] },
      { from: [32, 2.6, 28], to: [30, 3.4, 12], look: [29, 1.6, -10] },
      { from: [-34, 4.6, -8.4], to: [-20, 4.2, -12], look: [-27, 1, -17] },
    ],
  };
}
