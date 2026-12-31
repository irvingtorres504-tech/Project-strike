import { CircleGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PropertyBinding, Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneModel } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { WeaponId } from '@strike/shared';
import { CUSTOM_WEAPONS } from './customModels.ts';
import { addReflective, Kit } from './kit.ts';

/**
 * Weapon models. The barrel points along -Z and the origin sits at the top of the grip.
 * Named moving parts let one animation system drive every weapon.
 */
export interface WeaponModel {
  root: Group;
  /** Detachable magazine, if any. */
  mag: Object3D | null;
  /** Bolt, slide or pump: slides back along +Z. */
  action: Object3D | null;
  actionTravel: number;
  muzzle: Vector3;
  eject: Vector3;
  gripR: Vector3;
  gripL: Vector3;
  /** Height of the sight line above the origin, and eye distance when aiming. */
  sightY: number;
  adsZ: number;
  /** First-person rest position. */
  hip: Vector3;
}

const GUN = '#2b2f33', DARK = '#17191b', POLY = '#30332f', BARE = '#7d8388', TAN = '#8a7452';
const V = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);

function assemble(body: Kit, mag: Kit | null, action: Kit | null): Pick<WeaponModel, 'root' | 'mag' | 'action'> {
  const root = new Group();
  root.add(body.build(true));
  const m = mag?.build(true) ?? null, a = action?.build(true) ?? null;
  if (m) root.add(m);
  if (a) root.add(a);
  return { root, mag: m, action: a };
}

function rifle(): WeaponModel {
  const k = new Kit()
    .profile('metal', GUN, [[0.1, 0.012], [0.1, 0.07], [0.02, 0.082], [-0.25, 0.082], [-0.25, 0.018], [-0.06, 0.012]], 0.044)
    .profile('poly', POLY, [[0.07, 0.014], [-0.17, 0.014], [-0.165, -0.02], [-0.075, -0.024], [0.03, -0.016], [0.07, -0.004]], 0.038)
    // Angular handguard with cooling cuts.
    .profile('poly', POLY, [[-0.25, 0.076], [-0.49, 0.07], [-0.52, 0.055], [-0.49, 0.016], [-0.25, 0.01]], 0.05)
    .profile('poly', DARK, [[0.03, 0.0], [-0.022, 0.0], [0.012, -0.11], [0.062, -0.106]], 0.034)
    .profile('poly', POLY, [[0.1, 0.066], [0.17, 0.062], [0.34, 0.07], [0.35, -0.05], [0.315, -0.056], [0.27, 0.0], [0.1, 0.016]], 0.036)
    .box('poly', DARK, 0, 0.01, 0.352, 0.036, 0.13, 0.014)
    .tube('metal', DARK, 0, 0.046, -0.57, 0.0095, 0.17).tube('metal', GUN, 0, 0.046, -0.655, 0.0155, 0.062)
    .box('metal', BARE, 0, 0.046, -0.688, 0.012, 0.012, 0.004)
    // Trigger and guard.
    .profile('metal', DARK, [[-0.022, -0.016], [-0.075, -0.018], [-0.075, -0.05], [-0.022, -0.05], [-0.022, -0.044], [-0.069, -0.044], [-0.069, -0.022], [-0.022, -0.022]], 0.012)
    .box('metal', BARE, 0, -0.03, -0.045, 0.006, 0.02, 0.006, 0.3)
    // Rail and reflex sight.
    .box('metal', DARK, 0, 0.088, -0.12, 0.022, 0.012, 0.26)
    .box('metal', DARK, 0, 0.1, -0.09, 0.036, 0.014, 0.07)
    .box('metal', DARK, -0.019, 0.129, -0.09, 0.005, 0.05, 0.05).box('metal', DARK, 0.019, 0.129, -0.09, 0.005, 0.05, 0.05)
    .box('metal', DARK, 0, 0.155, -0.09, 0.043, 0.006, 0.05)
    .box('poly', '#c9702a', 0.0232, 0.04, -0.2, 0.002, 0.012, 0.05).box('poly', '#c9702a', -0.0232, 0.04, -0.2, 0.002, 0.012, 0.05);
  // Left side, the one its owner sees: seam, pins, selector and catch.
  k.box('metal', DARK, -0.0222, 0.036, -0.08, 0.0012, 0.0022, 0.32).box('metal', BARE, -0.0235, 0.022, 0.012, 0.004, 0.006, 0.024, 0.5).tube('metal', BARE, -0.022, 0.022, 0.012, 0.0062, 0.005, 'x')
    .box('metal', '#3d4348', -0.0228, 0.03, -0.108, 0.003, 0.024, 0.012).box('metal', '#4b5258', -0.0222, 0.062, -0.17, 0.0012, 0.013, 0.07);
  for (const z of [0.075, -0.045, -0.215]) k.tube('metal', BARE, 0, 0.026, z, 0.0044, 0.0462, 'x');
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) k.box('metal', DARK, s * 0.0246, 0.046, -0.295 - i * 0.041, 0.003, 0.024, 0.02, 0.35);
  for (let i = 0; i < 9; i++) k.box('metal', GUN, 0, 0.0955, -0.005 - i * 0.028, 0.024, 0.005, 0.012);
  const mag = new Kit()
    .profile('poly', '#25282a', [[-0.092, 0.0], [-0.152, 0.0], [-0.168, -0.1], [-0.196, -0.185], [-0.132, -0.202], [-0.106, -0.11]], 0.026)
    .profile('metal', DARK, [[-0.13, -0.2], [-0.2, -0.183], [-0.203, -0.195], [-0.132, -0.213]], 0.032);
  const act = new Kit().box('metal', BARE, 0.026, 0.058, -0.03, 0.014, 0.011, 0.024).box('metal', '#3c4146', 0.0215, 0.052, -0.09, 0.003, 0.026, 0.09);
  return { ...assemble(k, mag, act), actionTravel: 0.06, muzzle: V(0, 0.046, -0.7), eject: V(0.03, 0.055, -0.09), gripR: V(0, -0.05, 0.02), gripL: V(0, 0.0, -0.37), sightY: 0.129, adsZ: -0.21, hip: V(0.135, -0.178, -0.35) };
}

function smg(): WeaponModel {
  const k = new Kit()
    .profile('metal', '#33383c', [[0.09, 0.0], [0.09, 0.066], [-0.2, 0.07], [-0.23, 0.058], [-0.23, 0.01], [-0.04, 0.0]], 0.042)
    .profile('poly', DARK, [[0.034, 0.002], [-0.024, 0.002], [0.006, -0.1], [0.056, -0.096]], 0.032)
    .profile('poly', '#3a3f38', [[-0.075, 0.008], [-0.14, 0.008], [-0.142, -0.036], [-0.078, -0.036]], 0.036)
    .tube('metal', DARK, 0, 0.038, -0.29, 0.018, 0.13).tube('metal', '#0c0d0e', 0, 0.038, -0.357, 0.007, 0.01)
    .profile('metal', DARK, [[-0.024, -0.004], [-0.074, -0.004], [-0.074, -0.034], [-0.024, -0.034], [-0.024, -0.028], [-0.068, -0.028], [-0.068, -0.01], [-0.024, -0.01]], 0.011)
    // Wire stock.
    .box('metal', DARK, 0.014, 0.05, 0.17, 0.006, 0.008, 0.18).box('metal', DARK, -0.014, 0.05, 0.17, 0.006, 0.008, 0.18)
    .profile('poly', DARK, [[0.25, 0.07], [0.27, 0.07], [0.27, -0.04], [0.252, -0.04]], 0.034)
    // Stubby vertical grip.
    .profile('poly', DARK, [[-0.18, 0.01], [-0.216, 0.01], [-0.212, -0.07], [-0.186, -0.07]], 0.028)
    // Ring sight and post.
    .box('metal', DARK, 0, 0.076, -0.05, 0.02, 0.01, 0.23)
    .box('metal', DARK, -0.012, 0.095, 0.035, 0.004, 0.03, 0.012).box('metal', DARK, 0.012, 0.095, 0.035, 0.004, 0.03, 0.012)
    .box('metal', DARK, 0, 0.093, -0.2, 0.003, 0.026, 0.006).box('metal', DARK, -0.013, 0.093, -0.2, 0.003, 0.03, 0.01).box('metal', DARK, 0.013, 0.093, -0.2, 0.003, 0.03, 0.01)
    .box('poly', '#d5b13c', 0.022, 0.036, 0.03, 0.002, 0.03, 0.01).box('poly', '#d5b13c', 0.022, 0.036, 0.012, 0.002, 0.03, 0.01);
  k.box('metal', DARK, -0.0212, 0.03, -0.07, 0.0012, 0.002, 0.28).box('metal', BARE, -0.0225, 0.014, 0.018, 0.003, 0.006, 0.022, 0.4).box('metal', '#4a5055', -0.0213, 0.052, -0.1, 0.0012, 0.012, 0.06);
  for (const z of [0.07, -0.03, -0.18]) k.tube('metal', BARE, 0, 0.016, z, 0.004, 0.0442, 'x');
  for (let i = 0; i < 4; i++) k.tube('metal', '#24282b', 0, 0.038, -0.245 - i * 0.028, 0.0195, 0.008);
  const mag = new Kit().profile('metal', '#1c1f21', [[-0.088, -0.01], [-0.128, -0.01], [-0.136, -0.2], [-0.096, -0.204]], 0.022).box('poly', DARK, 0, -0.204, -0.117, 0.028, 0.012, 0.05);
  const act = new Kit().tube('metal', BARE, -0.03, 0.052, -0.16, 0.007, 0.026, 'x').box('metal', '#4a5055', 0.0212, 0.045, -0.06, 0.002, 0.02, 0.06);
  return { ...assemble(k, mag, act), actionTravel: 0.05, muzzle: V(0, 0.038, -0.37), eject: V(0.03, 0.05, -0.06), gripR: V(0, -0.045, 0.016), gripL: V(0, -0.03, -0.198), sightY: 0.106, adsZ: -0.24, hip: V(0.13, -0.165, -0.33) };
}

/** The glowing dot of a closed sight, facing the eye. */
function dot(y: number, z: number): Group {
  const halo = new Mesh(new CircleGeometry(0.0021, 16), new MeshBasicMaterial({ color: '#ff3a22', transparent: true, opacity: 0.32, depthWrite: false, toneMapped: false }));
  const core = new Mesh(new CircleGeometry(0.0009, 12), new MeshBasicMaterial({ color: '#ff4a30', toneMapped: false }));
  core.position.z = 0.0002;
  const g = new Group().add(halo, core);
  g.position.set(0, y, z);
  return g;
}

/** Short and thick at the front: the barrel ends inside a full-length suppressor. */
function carbine(): WeaponModel {
  const SLATE = '#3b4850', PALE = '#8fb4c0';
  const k = new Kit()
    .profile('metal', '#30373c', [[0.095, 0.012], [0.095, 0.066], [0.04, 0.08], [-0.2, 0.08], [-0.2, 0.016], [-0.06, 0.01]], 0.044)
    .profile('poly', SLATE, [[0.075, 0.014], [-0.15, 0.014], [-0.155, -0.018], [-0.075, -0.024], [0.03, -0.018], [0.075, -0.004]], 0.038)
    .profile('poly', DARK, [[0.032, 0.0], [-0.022, 0.0], [0.014, -0.106], [0.064, -0.1]], 0.034)
    // Short slab handguard, then nothing but suppressor.
    .profile('poly', SLATE, [[-0.2, 0.084], [-0.33, 0.084], [-0.37, 0.066], [-0.37, 0.026], [-0.33, 0.006], [-0.2, 0.004]], 0.058)
    .tube('metal', '#1d2023', 0, 0.045, -0.49, 0.0265, 0.28).tube('metal', '#30353a', 0, 0.045, -0.374, 0.029, 0.014)
    .tube('metal', '#2a2f33', 0, 0.045, -0.623, 0.0265, 0.016, 'z', 0.023).ring('metal', '#0b0c0d', 0, 0.045, -0.632, 0.0165, 0.007, 0.004)
    .profile('metal', DARK, [[-0.022, -0.016], [-0.075, -0.018], [-0.075, -0.05], [-0.022, -0.05], [-0.022, -0.044], [-0.069, -0.044], [-0.069, -0.022], [-0.022, -0.022]], 0.012)
    .box('metal', BARE, 0, -0.03, -0.045, 0.006, 0.02, 0.006, 0.3)
    // Side-folding skeleton stock.
    .box('metal', DARK, 0, 0.044, 0.104, 0.034, 0.05, 0.022)
    .tube('metal', '#30373c', 0, 0.058, 0.2, 0.0095, 0.19).tube('metal', '#30373c', 0, 0.0, 0.195, 0.007, 0.2)
    .box('metal', '#30373c', 0, 0.03, 0.16, 0.009, 0.056, 0.012, -0.5)
    .profile('poly', DARK, [[0.285, 0.076], [0.31, 0.074], [0.312, -0.052], [0.298, -0.056], [0.283, -0.02]], 0.034)
    .box('poly', SLATE, 0, 0.069, 0.215, 0.026, 0.016, 0.1)
    // Rail and a closed red-dot tube that stays open to look through.
    .box('metal', DARK, 0, 0.086, -0.13, 0.022, 0.012, 0.34).box('metal', DARK, 0, 0.099, -0.075, 0.026, 0.02, 0.044)
    .ring('metal', '#1d2023', 0, 0.13, -0.075, 0.0245, 0.0205, 0.075, 22).ring('metal', DARK, 0, 0.13, -0.118, 0.0262, 0.0205, 0.014, 22).ring('metal', DARK, 0, 0.13, -0.033, 0.0258, 0.0205, 0.01, 22)
    .tube('metal', '#30353a', 0.0265, 0.13, -0.075, 0.0085, 0.012, 'x').tube('metal', '#30353a', 0, 0.156, -0.075, 0.008, 0.009, 'y')
    .box('poly', PALE, -0.0296, 0.066, -0.265, 0.002, 0.005, 0.09).box('poly', PALE, 0.0296, 0.066, -0.265, 0.002, 0.005, 0.09);
  k.box('metal', DARK, -0.0222, 0.036, -0.06, 0.0012, 0.0022, 0.26).box('metal', BARE, -0.0235, 0.02, 0.012, 0.004, 0.006, 0.024, 0.5).tube('metal', BARE, -0.022, 0.02, 0.012, 0.0062, 0.005, 'x')
    .box('metal', '#48545b', -0.0222, 0.062, -0.12, 0.0012, 0.013, 0.07);
  for (const z of [0.07, -0.045, -0.18]) k.tube('metal', BARE, 0, 0.024, z, 0.0044, 0.0462, 'x');
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) k.box('poly', DARK, s * 0.0292, 0.03, -0.232 - i * 0.036, 0.002, 0.022, 0.02, 0.35);
  // Machined bands along the suppressor.
  for (let i = 0; i < 6; i++) k.tube('metal', '#2b3034', 0, 0.045, -0.41 - i * 0.034, 0.0276, 0.007);
  for (let i = 0; i < 10; i++) k.box('metal', '#30373c', 0, 0.0935, 0.02 - i * 0.032, 0.024, 0.005, 0.013);
  const mag = new Kit()
    .profile('poly', '#22292d', [[-0.088, 0.0], [-0.146, 0.0], [-0.156, -0.086], [-0.17, -0.15], [-0.108, -0.164], [-0.096, -0.086]], 0.026)
    .profile('poly', SLATE, [[-0.106, -0.158], [-0.172, -0.144], [-0.177, -0.158], [-0.109, -0.174]], 0.033).box('poly', PALE, -0.0138, -0.07, -0.124, 0.002, 0.05, 0.007, -0.12);
  const act = new Kit().box('metal', BARE, -0.027, 0.066, -0.17, 0.016, 0.01, 0.014).box('metal', '#3c4146', 0.0215, 0.05, -0.085, 0.003, 0.024, 0.08);
  const parts = assemble(k, mag, act);
  parts.root.add(dot(0.13, -0.09));
  return { ...parts, actionTravel: 0.055, muzzle: V(0, 0.045, -0.64), eject: V(0.03, 0.055, -0.085), gripR: V(0, -0.05, 0.02), gripL: V(0, -0.012, -0.28), sightY: 0.13, adsZ: -0.2, hip: V(0.135, -0.176, -0.34) };
}

/** Long, lean and tan, with daylight through the stock. */
function dmr(): WeaponModel {
  const SAND = '#8d7a58', SAND2 = '#6f6047';
  const k = new Kit()
    .profile('metal', '#34393d', [[0.1, 0.01], [0.1, 0.066], [0.03, 0.08], [-0.25, 0.08], [-0.25, 0.014], [-0.07, 0.008]], 0.046)
    .profile('metal', '#292d31', [[0.075, 0.014], [-0.17, 0.014], [-0.172, -0.02], [-0.075, -0.024], [0.03, -0.016], [0.075, -0.004]], 0.04)
    .profile('poly', DARK, [[0.032, 0.0], [-0.022, 0.0], [0.012, -0.112], [0.064, -0.106]], 0.034)
    // Slim handguard with long slots.
    .profile('poly', SAND, [[-0.25, 0.076], [-0.56, 0.07], [-0.575, 0.058], [-0.575, 0.03], [-0.55, 0.018], [-0.25, 0.012]], 0.044)
    .tube('metal', DARK, 0, 0.046, -0.67, 0.0105, 0.22).box('metal', '#292d31', 0, 0.05, -0.605, 0.026, 0.034, 0.034)
    // Two-chamber muzzle brake.
    .box('metal', '#292d31', 0, 0.046, -0.812, 0.03, 0.028, 0.07).box('metal', '#0c0d0e', 0, 0.046, -0.798, 0.032, 0.016, 0.014).box('metal', '#0c0d0e', 0, 0.046, -0.824, 0.032, 0.016, 0.014).tube('metal', '#0c0d0e', 0, 0.046, -0.848, 0.006, 0.004)
    .profile('metal', DARK, [[-0.022, -0.016], [-0.075, -0.018], [-0.075, -0.052], [-0.022, -0.052], [-0.022, -0.046], [-0.069, -0.046], [-0.069, -0.022], [-0.022, -0.022]], 0.012)
    .box('metal', BARE, 0, -0.03, -0.045, 0.006, 0.02, 0.006, 0.3)
    // Skeleton stock: comb, lower strut and pad around a hole.
    .profile('poly', SAND, [[0.1, 0.064], [0.34, 0.066], [0.34, 0.03], [0.2, 0.034], [0.1, 0.026]], 0.036)
    .profile('poly', SAND, [[0.13, 0.03], [0.17, 0.03], [0.345, -0.034], [0.345, -0.066], [0.31, -0.068]], 0.032)
    .profile('poly', SAND, [[0.315, 0.064], [0.35, 0.064], [0.35, -0.066], [0.322, -0.066]], 0.036).box('poly', DARK, 0, 0.0, 0.359, 0.04, 0.138, 0.018)
    .box('poly', SAND2, 0, 0.082, 0.235, 0.032, 0.026, 0.12).tube('metal', BARE, 0, 0.055, 0.235, 0.006, 0.039, 'x')
    // Mid-range scope on a one-piece mount.
    .box('metal', DARK, 0, 0.087, -0.13, 0.022, 0.012, 0.25).box('metal', '#292d31', 0, 0.1, -0.08, 0.022, 0.016, 0.12)
    .box('metal', '#292d31', 0, 0.114, -0.125, 0.026, 0.022, 0.018).box('metal', '#292d31', 0, 0.114, -0.035, 0.026, 0.022, 0.018)
    .tube('metal', DARK, 0, 0.128, -0.075, 0.0145, 0.2).tube('metal', DARK, 0, 0.128, -0.205, 0.021, 0.055).tube('metal', DARK, 0, 0.128, -0.168, 0.0145, 0.02, 'z', 0.021)
    .tube('metal', DARK, 0, 0.128, 0.045, 0.0195, 0.055, 'z', 0.0175).tube('metal', '#34393d', 0, 0.128, 0.004, 0.0185, 0.014)
    .tube('metal', '#34393d', 0, 0.149, -0.08, 0.0105, 0.02, 'y').tube('metal', '#34393d', 0.022, 0.128, -0.08, 0.0095, 0.018, 'x')
    .tube('metal', '#5f3b22', 0, 0.128, -0.2335, 0.018, 0.002);
  k.box('metal', DARK, -0.0232, 0.036, -0.08, 0.0012, 0.0022, 0.32).box('metal', BARE, -0.0245, 0.02, 0.012, 0.004, 0.006, 0.024, 0.5).tube('metal', BARE, -0.023, 0.02, 0.012, 0.0062, 0.005, 'x')
    .box('metal', '#4b5258', -0.0232, 0.062, -0.17, 0.0012, 0.013, 0.07);
  for (const z of [0.075, -0.045, -0.215]) k.tube('metal', BARE, 0, 0.026, z, 0.0044, 0.0482, 'x');
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) k.box('poly', '#2f2a20', s * 0.0217, 0.045, -0.3 - i * 0.068, 0.002, 0.016, 0.046);
  for (let i = 0; i < 9; i++) k.box('metal', '#34393d', 0, 0.0945, -0.018 - i * 0.028, 0.024, 0.005, 0.012);
  const mag = new Kit()
    .profile('metal', '#25282a', [[-0.086, 0.0], [-0.162, 0.0], [-0.168, -0.094], [-0.094, -0.1]], 0.03)
    .profile('poly', DARK, [[-0.092, -0.096], [-0.17, -0.09], [-0.172, -0.102], [-0.094, -0.109]], 0.035).box('metal', '#34393d', -0.0156, -0.045, -0.126, 0.0016, 0.06, 0.012);
  const act = new Kit().box('metal', BARE, 0.03, 0.06, -0.05, 0.018, 0.012, 0.014).box('metal', '#3c4146', 0.0225, 0.052, -0.1, 0.003, 0.026, 0.09);
  return { ...assemble(k, mag, act), actionTravel: 0.07, muzzle: V(0, 0.046, -0.85), eject: V(0.03, 0.055, -0.1), gripR: V(0, -0.05, 0.02), gripL: V(0, 0.002, -0.4), sightY: 0.128, adsZ: -0.2, hip: V(0.135, -0.178, -0.34) };
}

/** A slab of a receiver over a box of eighty rounds. */
function lmg(): WeaponModel {
  const GREEN = '#4d5441', STEEL = '#33383a';
  const k = new Kit()
    .profile('metal', STEEL, [[0.13, -0.004], [0.13, 0.066], [0.09, 0.076], [-0.3, 0.076], [-0.3, 0.0]], 0.06)
    // Feed cover with a latch, ribs and the tray lip on its left.
    .profile('metal', '#272b2d', [[0.07, 0.074], [0.055, 0.1], [-0.17, 0.104], [-0.21, 0.092], [-0.21, 0.074]], 0.056)
    .box('metal', BARE, 0, 0.1, 0.052, 0.03, 0.01, 0.018).box('metal', '#272b2d', -0.04, 0.066, -0.12, 0.03, 0.008, 0.09)
    .profile('poly', DARK, [[0.034, 0.0], [-0.022, 0.0], [0.012, -0.114], [0.066, -0.108]], 0.038)
    .profile('metal', DARK, [[-0.022, -0.008], [-0.08, -0.008], [-0.08, -0.046], [-0.022, -0.046], [-0.022, -0.04], [-0.074, -0.04], [-0.074, -0.014], [-0.022, -0.014]], 0.014)
    .box('metal', BARE, 0, -0.024, -0.046, 0.006, 0.02, 0.006, 0.3)
    .profile('poly', GREEN, [[0.13, 0.07], [0.19, 0.074], [0.37, 0.07], [0.375, -0.07], [0.33, -0.074], [0.26, -0.012], [0.13, -0.002]], 0.044).box('poly', DARK, 0, 0.0, 0.382, 0.048, 0.152, 0.018)
    .box('metal', DARK, 0, 0.079, 0.36, 0.05, 0.01, 0.05)
    // Handguard, heavy barrel, gas tube and flash hider.
    .profile('poly', GREEN, [[-0.3, 0.03], [-0.5, 0.026], [-0.51, 0.006], [-0.3, -0.004]], 0.056)
    .tube('metal', '#1f2224', 0, 0.056, -0.51, 0.0165, 0.42).tube('metal', STEEL, 0, 0.022, -0.55, 0.0095, 0.12)
    .box('metal', STEEL, 0, 0.04, -0.62, 0.032, 0.058, 0.034).tube('metal', STEEL, 0, 0.056, -0.755, 0.0195, 0.075, 'z', 0.0225).tube('metal', '#0b0c0d', 0, 0.056, -0.794, 0.0125, 0.004)
    // Carrying handle, folded to the right so the sights stay clear.
    .box('metal', DARK, 0.026, 0.084, -0.335, 0.01, 0.054, 0.014, 0, 0, -0.75).box('metal', DARK, 0.026, 0.084, -0.455, 0.01, 0.054, 0.014, 0, 0, -0.75).tube('poly', DARK, 0.046, 0.105, -0.395, 0.0115, 0.15)
    // Rear aperture and hooded front post.
    .box('metal', DARK, 0, 0.108, 0.015, 0.03, 0.014, 0.026).ring('metal', DARK, 0, 0.134, 0.015, 0.0175, 0.0125, 0.008, 20)
    .box('metal', DARK, 0, 0.09, -0.62, 0.012, 0.06, 0.016).box('metal', '#dcd6bc', 0, 0.1265, -0.622, 0.0042, 0.015, 0.006)
    .box('metal', DARK, -0.0155, 0.128, -0.62, 0.004, 0.03, 0.014, 0, 0, 0.18).box('metal', DARK, 0.0155, 0.128, -0.62, 0.004, 0.03, 0.014, 0, 0, -0.18).box('metal', DARK, 0, 0.115, -0.62, 0.034, 0.006, 0.014);
  // Folded bipod.
  for (const s of [-1, 1]) k.tube('metal', STEEL, s * 0.03, 0.022, -0.47, 0.0065, 0.3).box('poly', DARK, s * 0.03, 0.018, -0.316, 0.016, 0.022, 0.03).tube('metal', STEEL, s * 0.019, 0.026, -0.618, 0.007, 0.03, 'x');
  for (let i = 0; i < 7; i++) k.tube('metal', '#2c3032', 0, 0.056, -0.335 - i * 0.021, 0.0205, 0.008);
  for (let i = 0; i < 5; i++) k.box('metal', '#33383a', 0, 0.1055, -0.02 - i * 0.034, 0.036, 0.004, 0.012);
  for (let i = 0; i < 6; i++) for (const s of [-1, 1]) k.box('poly', '#383d30', s * 0.0285, 0.015, -0.325 - i * 0.03, 0.002, 0.022, 0.014);
  for (const z of [0.1, -0.02, -0.26]) k.tube('metal', BARE, 0, 0.012, z, 0.0052, 0.0625, 'x');
  k.box('metal', '#4b5258', -0.0306, 0.05, 0.03, 0.0012, 0.014, 0.09).tube('metal', BARE, -0.0315, 0.02, 0.055, 0.007, 0.005, 'x');
  const mag = new Kit()
    .box('poly', GREEN, -0.012, -0.078, -0.16, 0.098, 0.138, 0.15).box('poly', '#3a402f', -0.012, -0.012, -0.16, 0.104, 0.014, 0.156).box('poly', '#3a402f', -0.012, -0.1, -0.16, 0.103, 0.012, 0.155)
    .box('poly', '#c8c2a4', -0.0618, -0.055, -0.16, 0.0016, 0.03, 0.07).box('metal', BARE, -0.012, -0.02, -0.083, 0.03, 0.02, 0.006);
  // The belt climbing from the box into the tray.
  for (let i = 0; i < 6; i++) { const y = -0.004 + i * 0.0135, x = -0.052 + Math.max(0, i - 3) * 0.006; mag.tube('metal', '#c59a3d', x, y, -0.115, 0.0052, 0.05).tube('metal', '#8c5a35', x, y, -0.15, 0.0042, 0.022, 'z', 0.0014); }
  const act = new Kit().box('metal', BARE, 0.04, 0.034, -0.14, 0.026, 0.012, 0.014).tube('metal', DARK, 0.055, 0.034, -0.14, 0.009, 0.014, 'x').box('metal', '#1f2224', 0.0305, 0.034, -0.1, 0.003, 0.012, 0.1);
  return { ...assemble(k, mag, act), actionTravel: 0.09, muzzle: V(0, 0.056, -0.8), eject: V(0.035, 0.05, -0.1), gripR: V(0, -0.05, 0.02), gripL: V(0, -0.016, -0.4), sightY: 0.134, adsZ: -0.2, hip: V(0.15, -0.19, -0.33) };
}

function sniper(): WeaponModel {
  const k = new Kit()
    .profile('poly', '#4c5140', [[0.36, 0.062], [0.36, -0.05], [0.32, -0.056], [0.2, -0.02], [0.08, -0.012], [-0.4, 0.0], [-0.42, 0.03], [-0.1, 0.036], [0.05, 0.034], [0.12, 0.05]], 0.046)
    .profile('poly', '#4c5140', [[0.07, -0.005], [0.01, -0.005], [0.035, -0.1], [0.082, -0.096]], 0.036)
    .box('poly', '#3b4032', 0, 0.075, 0.24, 0.038, 0.024, 0.15).box('poly', DARK, 0, 0.005, 0.368, 0.042, 0.12, 0.016)
    .tube('metal', GUN, 0, 0.052, -0.08, 0.019, 0.3).tube('metal', DARK, 0, 0.052, -0.5, 0.013, 0.56, 'z', 0.0105)
    .tube('metal', GUN, 0, 0.052, -0.81, 0.0195, 0.09).box('metal', '#0c0d0e', 0, 0.052, -0.8, 0.042, 0.012, 0.014).box('metal', '#0c0d0e', 0, 0.052, -0.83, 0.042, 0.012, 0.014)
    .profile('metal', DARK, [[-0.0, -0.006], [-0.056, -0.004], [-0.056, -0.038], [0.0, -0.04], [0.0, -0.034], [-0.05, -0.033], [-0.05, -0.01], [0.0, -0.012]], 0.012)
    // Scope with turrets.
    .tube('metal', DARK, 0, 0.122, -0.03, 0.0155, 0.24).tube('metal', DARK, 0, 0.122, -0.185, 0.026, 0.085).tube('metal', DARK, 0, 0.122, 0.112, 0.0215, 0.06)
    .tube('metal', DARK, 0, 0.122, -0.138, 0.0155, 0.02, 'z', 0.026).tube('metal', GUN, 0, 0.145, -0.03, 0.012, 0.022, 'y').tube('metal', GUN, 0.024, 0.122, -0.03, 0.011, 0.02, 'x')
    .tube('metal', '#27506b', 0, 0.122, -0.2285, 0.0225, 0.002)
    .box('metal', GUN, 0, 0.093, -0.1, 0.02, 0.034, 0.022).box('metal', GUN, 0, 0.093, 0.05, 0.02, 0.034, 0.022)
    // Folded bipod.
    .tube('metal', DARK, -0.02, 0.0, -0.33, 0.006, 0.2).tube('metal', DARK, 0.02, 0.0, -0.33, 0.006, 0.2);
  const mag = new Kit().profile('metal', '#1c1f21', [[-0.06, 0.004], [-0.14, 0.004], [-0.14, -0.06], [-0.062, -0.064]], 0.03);
  const act = new Kit().tube('metal', BARE, 0, 0.056, 0.05, 0.0125, 0.09).tube('metal', BARE, 0.03, 0.05, 0.055, 0.005, 0.05, 'x').ball('poly', DARK, 0.06, 0.047, 0.055, 0.012);
  return { ...assemble(k, mag, act), actionTravel: 0.09, muzzle: V(0, 0.052, -0.87), eject: V(0.03, 0.06, -0.03), gripR: V(0, -0.045, 0.045), gripL: V(0, -0.008, -0.27), sightY: 0.122, adsZ: -0.2, hip: V(0.13, -0.175, -0.3) };
}

function shotgun(): WeaponModel {
  const k = new Kit()
    .profile('metal', '#393c3e', [[0.09, 0.0], [0.09, 0.062], [0.05, 0.072], [-0.16, 0.072], [-0.16, 0.0]], 0.044)
    .profile('poly', '#4a3524', [[0.09, 0.058], [0.36, 0.042], [0.365, -0.082], [0.3, -0.08], [0.17, -0.016], [0.09, 0.002]], 0.04)
    .box('poly', DARK, 0, -0.02, 0.37, 0.042, 0.13, 0.016)
    .profile('poly', '#4a3524', [[0.05, 0.004], [0.005, 0.004], [0.045, -0.09], [0.092, -0.082], [0.1, 0.0]], 0.034)
    .tube('metal', DARK, 0, 0.056, -0.4, 0.0145, 0.5).tube('metal', GUN, 0, 0.022, -0.37, 0.0135, 0.42).tube('metal', BARE, 0, 0.022, -0.585, 0.015, 0.02)
    .box('metal', DARK, 0, 0.04, -0.54, 0.03, 0.05, 0.02)
    .profile('metal', DARK, [[0.004, 0.0], [-0.05, 0.0], [-0.05, -0.034], [0.004, -0.034], [0.004, -0.028], [-0.044, -0.028], [-0.044, -0.006], [0.004, -0.006]], 0.012)
    .box('metal', '#d8d2b8', 0, 0.076, -0.635, 0.005, 0.01, 0.008).box('metal', DARK, -0.009, 0.078, -0.12, 0.005, 0.012, 0.02).box('metal', DARK, 0.009, 0.078, -0.12, 0.005, 0.012, 0.02);
  // Heat shield over the barrel.
  for (let i = 0; i < 8; i++) k.box('metal', '#24272a', 0, 0.072, -0.21 - i * 0.034, 0.03, 0.006, 0.02);
  // Spare shells on the receiver.
  for (let i = 0; i < 4; i++) k.tube('poly', '#a8322a', -0.031, 0.034, 0.045 - i * 0.03, 0.0095, 0.05, 'y').tube('metal', '#c59a3d', -0.031, 0.007, 0.045 - i * 0.03, 0.0098, 0.012, 'y');
  const pump = new Kit().tube('poly', '#4a3524', 0, 0.022, -0.32, 0.026, 0.15);
  for (let i = 0; i < 6; i++) pump.tube('poly', '#2f2117', 0, 0.022, -0.27 - i * 0.02, 0.0272, 0.006);
  return { ...assemble(k, null, pump), actionTravel: 0.085, muzzle: V(0, 0.056, -0.66), eject: V(0.03, 0.045, -0.06), gripR: V(0, -0.04, 0.05), gripL: V(0, 0.0, -0.32), sightY: 0.084, adsZ: -0.22, hip: V(0.13, -0.16, -0.3) };
}

function pistol(): WeaponModel {
  const k = new Kit()
    .profile('poly', '#2a2d2b', [[0.045, 0.018], [-0.13, 0.018], [-0.13, 0.0], [-0.05, -0.006], [-0.016, -0.012], [0.012, -0.112], [0.062, -0.106], [0.036, -0.01]], 0.03)
    .profile('metal', DARK, [[-0.016, -0.008], [-0.062, -0.004], [-0.062, -0.034], [-0.012, -0.038], [-0.013, -0.032], [-0.056, -0.029], [-0.056, -0.01], [-0.016, -0.014]], 0.01)
    .box('metal', BARE, 0, -0.02, -0.032, 0.005, 0.018, 0.005, 0.3).tube('metal', BARE, 0, 0.032, -0.128, 0.0065, 0.03);
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) k.box('poly', DARK, s * 0.0152, -0.045 - i * 0.012, 0.022 + i * 0.0036, 0.002, 0.005, 0.03);
  const slide = new Kit()
    .profile('metal', '#4b5157', [[0.05, 0.018], [0.05, 0.05], [0.042, 0.056], [-0.126, 0.056], [-0.138, 0.046], [-0.138, 0.018]], 0.027)
    .box('metal', DARK, 0, 0.06, 0.035, 0.018, 0.008, 0.008).box('metal', '#e8e2c8', 0, 0.06, -0.12, 0.004, 0.008, 0.006).box('metal', '#25292c', 0.0125, 0.045, -0.03, 0.003, 0.014, 0.034);
  for (let i = 0; i < 6; i++) for (const s of [-1, 1]) slide.box('metal', '#33383c', s * 0.0138, 0.036, 0.04 - i * 0.007, 0.002, 0.024, 0.003);
  const mag = new Kit().profile('metal', '#1c1f21', [[0.034, -0.02], [-0.006, -0.02], [0.014, -0.114], [0.056, -0.11]], 0.02).box('poly', DARK, 0, -0.114, 0.036, 0.03, 0.01, 0.054, -0.1);
  return { ...assemble(k, mag, slide), actionTravel: 0.038, muzzle: V(0, 0.036, -0.16), eject: V(0.02, 0.055, -0.03), gripR: V(0, -0.045, 0.018), gripL: V(-0.012, -0.055, 0.0), sightY: 0.0665, adsZ: -0.36, hip: V(0.11, -0.135, -0.36) };
}

/** Ported slide, compensator, forward grip and a magazine far too long for a pistol. */
function autopistol(): WeaponModel {
  const AMBER = '#d98c2b';
  const k = new Kit()
    .profile('poly', '#2e302f', [[0.05, 0.018], [-0.168, 0.018], [-0.168, -0.004], [-0.055, -0.008], [-0.016, -0.014], [0.012, -0.112], [0.064, -0.106], [0.04, -0.01]], 0.031)
    .profile('metal', DARK, [[-0.016, -0.01], [-0.066, -0.006], [-0.066, -0.036], [-0.012, -0.04], [-0.013, -0.034], [-0.06, -0.031], [-0.06, -0.012], [-0.016, -0.016]], 0.01)
    .box('metal', BARE, 0, -0.022, -0.034, 0.005, 0.018, 0.005, 0.3)
    // Compensator with angled vents.
    .profile('metal', '#23272a', [[-0.152, 0.014], [-0.152, 0.057], [-0.206, 0.054], [-0.212, 0.044], [-0.212, 0.014]], 0.03).tube('metal', '#0b0c0d', 0, 0.036, -0.2125, 0.0065, 0.003)
    .box('metal', '#0b0c0d', 0, 0.05, -0.17, 0.0315, 0.012, 0.007, 0.35).box('metal', '#0b0c0d', 0, 0.05, -0.188, 0.0315, 0.012, 0.007, 0.35)
    .profile('poly', DARK, [[-0.104, 0.0], [-0.142, 0.0], [-0.136, -0.066], [-0.112, -0.066]], 0.024)
    .box('poly', AMBER, 0.0157, 0.004, -0.085, 0.0016, 0.006, 0.05).box('poly', AMBER, -0.0157, 0.004, -0.085, 0.0016, 0.006, 0.05);
  for (let i = 0; i < 6; i++) for (const s of [-1, 1]) k.box('poly', DARK, s * 0.0157, -0.035 - i * 0.012, 0.02 + i * 0.0036, 0.002, 0.005, 0.03);
  for (let i = 0; i < 3; i++) k.box('poly', '#2e302f', 0, -0.016 - i * 0.016, -0.123, 0.0255, 0.005, 0.03);
  k.box('metal', BARE, -0.0165, 0.012, 0.03, 0.003, 0.006, 0.02, 0.4);
  const slide = new Kit()
    .profile('metal', '#565d63', [[0.056, 0.018], [0.056, 0.05], [0.046, 0.058], [-0.142, 0.058], [-0.15, 0.05], [-0.15, 0.018]], 0.028)
    .box('metal', DARK, 0, 0.0635, 0.04, 0.02, 0.01, 0.009).box('metal', '#565d63', 0, 0.0655, 0.0405, 0.0055, 0.0075, 0.0115).box('metal', AMBER, 0, 0.063, -0.136, 0.004, 0.0105, 0.006).box('metal', '#25292c', 0.013, 0.046, -0.02, 0.003, 0.014, 0.034);
  // Lightening cuts on top show the barrel.
  for (let i = 0; i < 3; i++) slide.box('metal', '#15181a', 0, 0.0555, -0.06 - i * 0.026, 0.018, 0.006, 0.016).tube('metal', '#a5854b', 0, 0.0535, -0.06 - i * 0.026, 0.006, 0.015);
  for (let i = 0; i < 6; i++) for (const s of [-1, 1]) slide.box('metal', '#3b4146', s * 0.0143, 0.037, 0.046 - i * 0.007, 0.002, 0.026, 0.003);
  const mag = new Kit()
    .profile('metal', '#1c1f21', [[0.036, -0.02], [-0.006, -0.02], [0.03, -0.206], [0.074, -0.198]], 0.021).box('poly', AMBER, 0, -0.206, 0.053, 0.03, 0.014, 0.056, -0.19);
  for (let i = 0; i < 4; i++) mag.box('metal', '#3b4146', 0, -0.126 - i * 0.018, 0.038 + i * 0.0036, 0.023, 0.003, 0.03, -0.19);
  return { ...assemble(k, mag, slide), actionTravel: 0.04, muzzle: V(0, 0.036, -0.22), eject: V(0.02, 0.055, -0.02), gripR: V(0, -0.045, 0.018), gripL: V(-0.004, -0.032, -0.118), sightY: 0.0685, adsZ: -0.36, hip: V(0.115, -0.135, -0.35) };
}

/** Height of the revolver's cylinder axis. */
export const CYLINDER_Y = 0.0295;

/** Bright steel, a full-length underlug and a walnut grip. The cylinder is the reload part, the hammer the action. */
function revolver(): WeaponModel {
  const WALNUT = '#6b4327', FRAME = '#8b9297', RIM = '#6c7378';
  const k = new Kit()
    // Frame around an open window for the cylinder.
    .profile('metal', FRAME, [[0.024, 0.02], [0.03, 0.05], [0.018, 0.064], [-0.1, 0.064], [-0.1, 0.056], [0.0, 0.056], [0.0, 0.004], [-0.1, 0.004], [-0.1, -0.006], [-0.02, -0.012], [0.022, -0.016]], 0.024)
    .profile('metal', FRAME, [[-0.066, 0.06], [-0.1, 0.06], [-0.1, -0.004], [-0.066, 0.002]], 0.024)
    // Heavy barrel: round on top, slab-sided underlug, ventilated rib.
    .tube('metal', FRAME, 0, 0.043, -0.18, 0.0135, 0.17).profile('metal', FRAME, [[-0.09, 0.044], [-0.262, 0.044], [-0.262, 0.026], [-0.25, 0.013], [-0.09, 0.009]], 0.021)
    .box('metal', RIM, 0, 0.063, -0.18, 0.009, 0.005, 0.166).tube('metal', '#0c0d0e', 0, 0.043, -0.2655, 0.0064, 0.003).tube('metal', RIM, 0, 0.021, -0.17, 0.0052, 0.18)
    .profile('metal', '#4b5257', [[-0.216, 0.064], [-0.248, 0.064], [-0.25, 0.078], [-0.24, 0.078]], 0.0045).box('poly', '#e0702a', 0, 0.0735, -0.2362, 0.0052, 0.008, 0.004, -0.5)
    .box('metal', '#4b5257', -0.0062, 0.0685, 0.004, 0.005, 0.011, 0.012).box('metal', '#4b5257', 0.0062, 0.0685, 0.004, 0.005, 0.011, 0.012)
    .profile('metal', RIM, [[-0.012, -0.012], [-0.066, -0.004], [-0.068, -0.034], [-0.012, -0.044], [-0.013, -0.038], [-0.061, -0.029], [-0.06, -0.01], [-0.014, -0.018]], 0.011)
    .box('metal', DARK, 0, -0.022, -0.033, 0.005, 0.02, 0.005, 0.35)
    // Swept walnut grip with a steel cap and a medallion.
    .profile('poly', WALNUT, [[0.028, 0.026], [0.006, 0.0], [-0.012, -0.014], [0.006, -0.05], [0.014, -0.108], [0.07, -0.116], [0.066, -0.07], [0.044, -0.02], [0.036, 0.016]], 0.032)
    .profile('metal', RIM, [[0.012, -0.106], [0.071, -0.114], [0.071, -0.121], [0.012, -0.113]], 0.034).tube('metal', '#c59a3d', 0, -0.036, 0.022, 0.006, 0.0335, 'x')
    .box('metal', '#4b5257', -0.0135, 0.034, 0.012, 0.004, 0.01, 0.018);
  for (let i = 0; i < 5; i++) k.box('metal', '#24282b', 0, 0.0588, -0.118 - i * 0.028, 0.0095, 0.004, 0.016);
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) k.box('poly', '#4a2d19', s * 0.0163, -0.052 - i * 0.011, 0.028 + i * 0.0035, 0.0012, 0.0035, 0.034);
  const cyl = new Kit().tube('metal', RIM, 0, CYLINDER_Y, -0.033, 0.0225, 0.056, 'z', 0.0225, 24).tube('metal', FRAME, 0, CYLINDER_Y, -0.064, 0.02, 0.004, 'z', 0.018, 24).tube('metal', BARE, 0, CYLINDER_Y, -0.068, 0.005, 0.014);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2, x = Math.sin(a), y = Math.cos(a);
    // Chambers in line with the barrel, flutes between them.
    cyl.tube('metal', '#c59a3d', x * 0.0135, CYLINDER_Y + y * 0.0135, -0.0035, 0.0062, 0.004).tube('metal', '#0c0d0e', x * 0.0135, CYLINDER_Y + y * 0.0135, -0.0657, 0.0056, 0.002);
    const b = a + Math.PI / 6;
    cyl.tube('metal', '#3d4348', Math.sin(b) * 0.0205, CYLINDER_Y + Math.cos(b) * 0.0205, -0.046, 0.0046, 0.034);
  }
  const hammer = new Kit().profile('metal', '#4b5257', [[0.014, 0.028], [0.026, 0.024], [0.034, 0.047], [0.055, 0.053], [0.053, 0.06], [0.034, 0.061], [0.02, 0.052]], 0.009);
  for (let i = 0; i < 3; i++) hammer.box('metal', '#24282b', 0, 0.0598 + i * 0.0004, 0.0515 - i * 0.005, 0.0095, 0.002, 0.002);
  return { ...assemble(k, cyl, hammer), actionTravel: 0.02, muzzle: V(0, 0.043, -0.27), eject: V(0, 0.03, -0.02), gripR: V(0, -0.048, 0.02), gripL: V(-0.012, -0.056, 0.002), sightY: 0.076, adsZ: -0.36, hip: V(0.115, -0.14, -0.35) };
}

function knife(): WeaponModel {
  const k = new Kit()
    .profile('metal', '#a9b1b6', [[-0.03, 0.014], [-0.19, 0.016], [-0.235, -0.004], [-0.2, -0.014], [-0.03, -0.016]], 0.005)
    .profile('metal', '#4c5257', [[-0.03, 0.016], [-0.15, 0.018], [-0.155, 0.009], [-0.03, 0.006]], 0.0062)
    .box('metal', DARK, 0, 0.0, -0.022, 0.016, 0.058, 0.012)
    .profile('poly', TAN, [[-0.018, 0.014], [0.1, 0.012], [0.112, -0.004], [0.1, -0.022], [0.04, -0.014], [-0.018, -0.018]], 0.022);
  for (let i = 0; i < 6; i++) k.box('poly', '#4d3f2b', 0, -0.002, 0.0 + i * 0.016, 0.0245, 0.036, 0.005);
  return { ...assemble(k, null, null), actionTravel: 0, muzzle: V(0, 0, -0.23), eject: V(0, 0, 0), gripR: V(0, -0.004, 0.04), gripL: V(-0.2, -0.12, 0.1), sightY: 0, adsZ: -0.3, hip: V(0.17, -0.15, -0.36) };
}

const FACTORY: Record<WeaponId, () => WeaponModel> = { rifle, carbine, smg, dmr, sniper, shotgun, lmg, pistol, autopistol, revolver, knife };

const loader = new GLTFLoader();
const external = new Map<WeaponId, Promise<Group | null>>();

/** Hangs a part from a pivot in the weapon's own axes, so animations work whatever transform the file gave it. */
function moving(root: Group, body: Group, name: string | undefined): Object3D | null {
  if (!name) return null;
  // The loader rewrites spaces and dots in names, so look for the rewritten one.
  const part = body.getObjectByName(PropertyBinding.sanitizeNodeName(name));
  if (!part) { console.warn(`[models] no part is named "${name}".`); return null; }
  const pivot = new Group();
  root.add(pivot);
  root.updateWorldMatrix(true, true);
  return pivot.attach(part);
}

/** Swap in a professional model when one is configured, keeping the built-in one if it cannot load. */
function applyCustom(id: WeaponId, m: WeaponModel): void {
  const c = CUSTOM_WEAPONS[id];
  if (!c) return;
  let p = external.get(id);
  if (!p) {
    p = loader.loadAsync(c.url).then((g) => g.scene, (err: unknown) => { console.warn(`[models] ${c.url} failed to load; using the built-in ${id}.`, err); return null; });
    external.set(id, p);
  }
  // Only the built-in parts go: the view model may have attached a muzzle flash by the time the file arrives.
  const builtIn = [...m.root.children];
  void p.then((scene) => {
    if (!scene) return;
    const body = cloneModel(scene) as Group;
    body.scale.setScalar(c.scale ?? 1);
    body.rotation.set(...(c.rotation ?? [0, 0, 0]));
    body.position.set(...(c.offset ?? [0, 0, 0]));
    body.traverse((o) => {
      o.castShadow = true;
      if (o instanceof Mesh) for (const mat of [o.material].flat()) if (mat instanceof MeshStandardMaterial) addReflective(mat, 0.75);
    });
    m.root.remove(...builtIn);
    m.root.add(body);
    m.mag = moving(m.root, body, c.magNode);
    m.action = moving(m.root, body, c.actionNode);
    if (c.muzzle) m.muzzle.set(...c.muzzle);
    if (c.sightY !== undefined) m.sightY = c.sightY;
    if (c.gripR) m.gripR.set(...c.gripR);
    if (c.gripL) m.gripL.set(...c.gripL);
  });
}

const templates = new Map<WeaponId, WeaponModel>();

/** A new copy of a weapon. Copies move independently but share their geometry, so making one is cheap. */
export function createWeapon(id: WeaponId): WeaponModel {
  let t = templates.get(id);
  if (!t) { t = FACTORY[id](); templates.set(id, t); }
  const from = t.root.children, root = t.root.clone(true);
  const part = (o: Object3D | null): Object3D | null => (o ? root.children[from.indexOf(o)]! : null);
  const m: WeaponModel = {
    ...t, root, mag: part(t.mag), action: part(t.action),
    muzzle: t.muzzle.clone(), eject: t.eject.clone(), gripR: t.gripR.clone(), gripL: t.gripL.clone(), hip: t.hip.clone(),
  };
  applyCustom(id, m);
  return m;
}
