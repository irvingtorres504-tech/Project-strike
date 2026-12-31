import { Btn, PLAYER, SPRINT, TICK_DT } from './constants.ts';
import { clamp, rng, shotSeed, viewDir, type Vec3 } from './math.ts';
import {
  ABILITIES, BLINK, DASH, NADE_MAX, NADE_ORDER, NADES, OVERDRIVE, STREAK_KILLS, THROW, UPDRAFT,
  type AbilityId, type NadeId, type PowerId,
} from './powers.ts';
import { launch, type Projectile } from './projectile.ts';
import { isSecondary, KNIFE_HEAVY, WEAPONS, type GunId, type PrimaryId, type SecondaryId, type WeaponDef, type WeaponId } from './weapons.ts';
import type { CollisionWorld } from './world.ts';

/** One fixed-step player input. The client only ever sends these; never positions or hits. */
export interface Cmd {
  seq: number;
  buttons: number;
  yaw: number;
  pitch: number;
  /** Server tick at which the client was rendering other players, for lag compensation. */
  viewTick: number;
}

/** Everything the predicted simulation of one player depends on. */
export interface PlayerSim {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  grounded: boolean;
  jumpHeld: boolean;
  /** 0 standing, 1 fully crouched. */
  crouch: number;
  slot: 0 | 1 | 2;
  /** Null once dropped, until another one is picked up. */
  primary: PrimaryId | null;
  secondary: SecondaryId | null;
  mag: [number, number];
  reserve: [number, number];
  cooldown: number;
  /** Cooldown left on each slot when it was put away, so switching never skips it. */
  rest: [number, number, number];
  reload: number;
  draw: number;
  triggerHeld: boolean;
  /** Shots into the recoil pattern; decays when not firing. */
  recoil: number;
  punchPitch: number;
  punchYaw: number;
  ads: number;

  /** Which of the one-press buttons were down on the previous command. See `EDGE`. */
  held: number;
  /** 0-1. Sprinting drains it. */
  stamina: number;
  /** Ran out completely: no sprinting until it has recovered a little. */
  winded: boolean;
  /** 0 normal, 1 full sprint. The weapon cannot fire while this is high. */
  sprint: number;
  /** Grenades left, in the order of NADE_ORDER, and the one selected. */
  nades: [number, number, number];
  nade: 0 | 1 | 2;
  /** Seconds left of the throwing motion. */
  throwT: number;
  /** Streak ability: which one, kills towards it, and uses left of one that has several. */
  ability: AbilityId;
  boost: number;
  charges: number;
  /** Seconds of Overdrive left. */
  haste: number;
  /** Power taken from a supply crate, and uses left. */
  power: PowerId | null;
  powerN: number;
  /** Seconds left of a dash. */
  dash: number;
  /** The next landing does no harm. */
  soft: boolean;
}

/** Buttons that act once per press. Their previous state travels in snapshots, one bit each. */
const EDGE = [Btn.Nade, Btn.NadeNext, Btn.Ability, Btn.Power] as const;
const edgeBits = (buttons: number): number => EDGE.reduce((n, b, i) => n | (buttons & b ? 1 << i : 0), 0);

export interface StepFlags { canMove: boolean; canShoot: boolean; busy: boolean }

export interface Shot {
  weapon: WeaponId;
  heavy: boolean;
  seed: number;
  yaw: number;
  pitch: number;
  spread: number;
  eye: Vec3;
}

/** A grenade leaving the hand. `seq` ties the thrower's own prediction to the server's announcement. */
export interface Throw { nade: NadeId; seq: number; from: Projectile }

export interface StepEvents {
  shot: Shot | null;
  jumped: boolean;
  /** Impact speed in m/s when touching down this step, else 0. */
  landed: number;
  reloadStarted: boolean;
  shellLoaded: boolean;
  switched: boolean;
  dryFire: boolean;
  /** The throwing motion began, and the grenade left the hand. */
  throwStarted: NadeId | null;
  threw: Throw | null;
  nadeSwitched: boolean;
  /** The streak ability or crate power was used this step. Movement ones have already been applied. */
  ability: AbilityId | null;
  power: PowerId | null;
}

export const newEvents = (): StepEvents => ({
  shot: null, jumped: false, landed: 0, reloadStarted: false, shellLoaded: false, switched: false, dryFire: false,
  throwStarted: null, threw: null, nadeSwitched: false, ability: null, power: null,
});

/** What a player picks in the menu. */
export interface Loadout { primary: PrimaryId; secondary: SecondaryId; ability: AbilityId }

export function createSim(primary: PrimaryId = 'rifle', secondary: SecondaryId = 'pistol', ability: AbilityId = 'overdrive'): PlayerSim {
  const p = WEAPONS[primary], s = WEAPONS[secondary];
  return {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    grounded: true, jumpHeld: false, crouch: 0,
    slot: 0, primary, secondary,
    mag: [p.mag, s.mag], reserve: [p.reserve, s.reserve],
    cooldown: 0, rest: [0, 0, 0], reload: 0, draw: 0, triggerHeld: false,
    recoil: 0, punchPitch: 0, punchYaw: 0, ads: 0,
    held: 0, stamina: 1, winded: false, sprint: 0,
    nades: [NADES.frag.start, NADES.flash.start, NADES.smoke.start], nade: 0, throwT: 0,
    ability, boost: 0, charges: 0, haste: 0, power: null, powerN: 0, dash: 0, soft: false,
  };
}

export const copySim = (s: PlayerSim): PlayerSim => ({
  ...s, mag: [s.mag[0], s.mag[1]], reserve: [s.reserve[0], s.reserve[1]], rest: [s.rest[0], s.rest[1], s.rest[2]],
  nades: [s.nades[0], s.nades[1], s.nades[2]],
});

/** What each slot holds: null for a gun that was dropped. */
export const slotWeapon = (s: PlayerSim, slot: number): WeaponId | null =>
  slot === 0 ? s.primary : slot === 1 ? s.secondary : 'knife';
export const heldWeapon = (s: PlayerSim): WeaponId => slotWeapon(s, s.slot) ?? 'knife';

/* ---------------- Dropping and picking up. Only the server calls these. ---------------- */

/** Bring out a slot as if its key had been pressed. */
function bringOut(s: PlayerSim, slot: 0 | 1 | 2): void {
  s.slot = slot;
  s.draw = WEAPONS[heldWeapon(s)].drawTime;
  s.reload = 0; s.recoil = 0; s.ads = 0;
  s.cooldown = s.rest[slot];
}

/** Take a gun out of a player's hands. Returns it with its ammunition, or null if that slot was empty. */
export function loseWeapon(s: PlayerSim, slot: 0 | 1): { w: GunId; mag: number; reserve: number } | null {
  const w = slotWeapon(s, slot) as GunId | null;
  if (!w) return null;
  const out = { w, mag: s.mag[slot], reserve: s.reserve[slot] };
  if (slot === 0) s.primary = null; else s.secondary = null;
  s.mag[slot] = 0; s.reserve[slot] = 0; s.rest[slot] = 0;
  if (s.slot === slot) bringOut(s, s.primary ? 0 : s.secondary ? 1 : 2);
  return out;
}

/** Put a gun in its slot, which must be empty. `draw` also brings it out. */
export function giveWeapon(s: PlayerSim, w: GunId, mag: number, reserve: number, draw: boolean): void {
  const slot = isSecondary(w) ? 1 : 0;
  if (isSecondary(w)) s.secondary = w; else s.primary = w;
  s.mag[slot] = mag; s.reserve[slot] = reserve; s.rest[slot] = 0;
  if (draw || s.slot === slot) bringOut(s, slot);
}

/** Add grenades of one kind, up to what fits. Returns false when there was no room. */
export function giveNade(s: PlayerSim, id: NadeId, n = 1): boolean {
  const i = NADE_ORDER.indexOf(id);
  if (s.nades[i]! >= NADE_MAX) return false;
  s.nades[i] = Math.min(NADE_MAX, s.nades[i]! + n);
  return true;
}

export const bodyHeight = (crouch: number): number =>
  PLAYER.height + (PLAYER.crouchHeight - PLAYER.height) * crouch;
export const eyeHeight = (crouch: number): number =>
  PLAYER.eye + (PLAYER.crouchEye - PLAYER.eye) * crouch;

export const eyeOf = (s: PlayerSim): Vec3 => ({ x: s.x, y: s.y + eyeHeight(s.crouch), z: s.z });

const R = PLAYER.radius;
/** Contact tolerance: absorbs float32 round trips of the authoritative state. */
const SKIN = 1e-3;
/** Smallest time that counts as still waiting. */
const EPS = 1e-6;

type Axis = 'x' | 'y' | 'z';

/** Move along one axis, stopping at the first solid. Returns the distance actually travelled. */
export function moveAxis(w: CollisionWorld, p: Vec3, height: number, axis: Axis, delta: number): number {
  if (delta === 0) return 0;
  const min = { x: p.x - R, y: p.y, z: p.z - R };
  const max = { x: p.x + R, y: p.y + height, z: p.z + R };
  const q0 = { x: min.x + SKIN, y: min.y + SKIN, z: min.z + SKIN };
  const q1 = { x: max.x - SKIN, y: max.y - SKIN, z: max.z - SKIN };
  if (delta > 0) q1[axis] = max[axis] + delta; else q0[axis] = min[axis] + delta;
  let d = delta;
  const lo = `${axis}0` as 'x0' | 'y0' | 'z0', hi = `${axis}1` as 'x1' | 'y1' | 'z1';
  for (const i of w.query(q0.x, q0.y, q0.z, q1.x, q1.y, q1.z)) {
    const b = w.boxes[i]!;
    if (delta > 0) {
      const room = b[lo] - max[axis];
      if (room > -SKIN * 4 && room < d) d = Math.max(0, room);
    } else {
      const room = b[hi] - min[axis];
      if (room < SKIN * 4 && room > d) d = Math.min(0, room);
    }
  }
  p[axis] += d;
  return d;
}

function fits(w: CollisionWorld, p: Vec3, height: number): boolean {
  return !w.overlaps(p.x - R + SKIN, p.y + SKIN, p.z - R + SKIN, p.x + R - SKIN, p.y + height - SKIN, p.z + R - SKIN);
}

export function maxSpeedOf(s: PlayerSim, buttons: number): number {
  const def = WEAPONS[heldWeapon(s)];
  let v = PLAYER.runSpeed * def.moveFactor;
  if (s.crouch > 0.5) v *= PLAYER.crouchFactor;
  else if (s.sprint > 0) v *= 1 + (SPRINT.factor - 1) * s.sprint;
  else if (buttons & Btn.Walk) v *= PLAYER.walkFactor;
  else if (s.ads > 0.3 && def.ads.zoom > 1) v *= PLAYER.adsFactor;
  if (s.haste > 0) v *= OVERDRIVE.speed;
  return v;
}

/** Sprinting needs both hands on the run: forwards, upright, and neither aiming, firing nor throwing. */
function stepSprint(s: PlayerSim, b: number, fwd: number): void {
  const dt = TICK_DT, tireless = s.haste > 0;
  if (s.winded && s.stamina >= SPRINT.recover - EPS) s.winded = false;
  const want = (b & Btn.Sprint) !== 0 && fwd > 0 && !(b & (Btn.Fire | Btn.Ads | Btn.Crouch)) && s.crouch < 0.5
    && s.throwT === 0 && (tireless || !s.winded);
  // In the air the pose is kept: a running jump lands running.
  if (s.grounded || !want) s.sprint = clamp(s.sprint + (want ? SPRINT.rampUp : -SPRINT.rampDown) * dt, 0, 1);
  if (want && !tireless) {
    if (s.grounded) s.stamina -= dt / SPRINT.drainSeconds;
    if (s.stamina <= EPS) { s.stamina = 0; s.winded = true; }
  } else s.stamina = Math.min(1, s.stamina + dt / SPRINT.regenSeconds);
}

/** Jump ahead along the ground in small steps, so thin walls are never skipped. */
function blink(w: CollisionWorld, s: PlayerSim, yaw: number): void {
  const height = bodyHeight(s.crouch), STEPS = 40, STEP = BLINK.distance / STEPS, dx = -Math.sin(yaw) * STEP, dz = -Math.cos(yaw) * STEP;
  const p: Vec3 = { x: s.x, y: s.y, z: s.z };
  const lift = moveAxis(w, p, height, 'y', PLAYER.stepHeight);
  for (let i = 0; i < STEPS; i++) {
    const mx = moveAxis(w, p, height, 'x', dx), mz = moveAxis(w, p, height, 'z', dz);
    if (Math.hypot(mx, mz) < STEP * 0.4) break;
  }
  moveAxis(w, p, height, 'y', -lift);
  s.x = p.x; s.y = p.y; s.z = p.z;
  s.vx = s.vz = 0; s.vy = Math.max(0, s.vy);
  s.grounded = false; s.soft = true;
}

/** Streak ability and crate power. What moves the player happens here; everything else is the server's job. */
function stepPowers(w: CollisionWorld, s: PlayerSim, cmd: Cmd, flags: StepFlags, pressed: number, wx: number, wz: number, ev: StepEvents): void {
  const dt = TICK_DT;
  s.haste = s.haste - dt > EPS ? s.haste - dt : 0;
  s.dash = s.dash - dt > EPS ? s.dash - dt : 0;
  if (!flags.canShoot || flags.busy) return;
  if (pressed & Btn.Ability) {
    if (s.ability === 'blink' && s.charges > 0) { s.charges--; ev.ability = 'blink'; }
    else if (s.boost >= STREAK_KILLS) {
      s.boost = 0; ev.ability = s.ability;
      if (s.ability === 'blink') s.charges = BLINK.uses - 1;
      if (s.ability === 'overdrive') { s.haste = ABILITIES.overdrive.seconds; s.stamina = 1; s.winded = false; }
    }
    if (ev.ability === 'blink') blink(w, s, cmd.yaw);
  }
  if (pressed & Btn.Power && s.power && s.powerN > 0 && s.dash === 0) {
    ev.power = s.power;
    if (--s.powerN === 0) s.power = null;
    if (ev.power === 'dash') {
      const still = wx === 0 && wz === 0;
      s.dash = DASH.seconds;
      s.vx = (still ? -Math.sin(cmd.yaw) : wx) * DASH.speed; s.vz = (still ? -Math.cos(cmd.yaw) : wz) * DASH.speed;
      s.vy = 0;
    }
    if (ev.power === 'updraft') { s.vy = UPDRAFT.speed; s.grounded = false; s.soft = true; }
  }
}

function stepMovement(w: CollisionWorld, s: PlayerSim, cmd: Cmd, flags: StepFlags, pressed: number, ev: StepEvents): void {
  const dt = TICK_DT;
  const b = flags.canMove && !flags.busy ? cmd.buttons : cmd.buttons & Btn.Crouch;

  // Crouch: shrinking is always possible, standing up needs headroom.
  const want = b & Btn.Crouch ? 1 : 0;
  const next = clamp(s.crouch + (want ? 1 : -1) * dt * 7, 0, 1);
  if (next >= s.crouch || fits(w, s, bodyHeight(next))) s.crouch = next;
  const height = bodyHeight(s.crouch);

  // Wish direction from keys and yaw.
  let fwd = (b & Btn.Forward ? 1 : 0) - (b & Btn.Back ? 1 : 0);
  let side = (b & Btn.Right ? 1 : 0) - (b & Btn.Left ? 1 : 0);
  const mag = Math.hypot(fwd, side);
  if (mag > 0) { fwd /= mag; side /= mag; }
  const sin = Math.sin(cmd.yaw), cos = Math.cos(cmd.yaw);
  const wx = -sin * fwd + cos * side;
  const wz = -cos * fwd - sin * side;
  stepSprint(s, b, fwd);
  const dashed = s.dash > 0;
  stepPowers(w, s, cmd, flags, pressed, wx, wz, ev);
  const top = maxSpeedOf(s, b), dashing = s.dash > 0;
  if (dashed && !dashing) {
    // A dash ends at running speed instead of sliding on.
    const speed = Math.hypot(s.vx, s.vz);
    if (speed > top) { s.vx *= top / speed; s.vz *= top / speed; }
  }

  if (s.grounded && !dashing) {
    const speed = Math.hypot(s.vx, s.vz);
    if (speed > 0) {
      const drop = Math.max(speed, PLAYER.stopSpeed) * PLAYER.friction * dt;
      const k = Math.max(0, speed - drop) / speed;
      s.vx *= k; s.vz *= k;
    }
  }
  if (mag > 0 && !dashing) {
    const wish = s.grounded ? top : Math.min(top, PLAYER.airWishCap);
    const accel = s.grounded ? PLAYER.accel : PLAYER.airAccel;
    const add = wish - (s.vx * wx + s.vz * wz);
    if (add > 0) {
      const a = Math.min(add, accel * top * dt);
      s.vx += wx * a; s.vz += wz * a;
    }
  }

  const jump = (b & Btn.Jump) !== 0;
  if (jump && !s.jumpHeld && s.grounded && !dashing) {
    s.vy = PLAYER.jumpSpeed;
    s.grounded = false;
    ev.jumped = true;
    // Cap carried speed so chained jumps never beat running.
    const speed = Math.hypot(s.vx, s.vz), cap = top * 1.05;
    if (speed > cap) { s.vx *= cap / speed; s.vz *= cap / speed; }
  }
  s.jumpHeld = jump;
  if (!s.grounded && !dashing) s.vy -= PLAYER.gravity * dt;

  // Horizontal move, with an automatic step up onto low ledges and stairs.
  const wasGrounded = s.grounded;
  const dx = s.vx * dt, dz = s.vz * dt;
  if (dx !== 0 || dz !== 0) {
    const flat: Vec3 = { x: s.x, y: s.y, z: s.z };
    const mx = moveAxis(w, flat, height, 'x', dx);
    const mz = moveAxis(w, flat, height, 'z', dz);
    let blockedX = mx !== dx, blockedZ = mz !== dz;
    let best = flat;
    if ((blockedX || blockedZ) && wasGrounded) {
      const up: Vec3 = { x: s.x, y: s.y, z: s.z };
      moveAxis(w, up, height, 'y', PLAYER.stepHeight);
      const ux = moveAxis(w, up, height, 'x', dx);
      const uz = moveAxis(w, up, height, 'z', dz);
      if (ux * ux + uz * uz > mx * mx + mz * mz + 1e-9) {
        moveAxis(w, up, height, 'y', -PLAYER.stepHeight);
        best = up;
        blockedX = ux !== dx; blockedZ = uz !== dz;
      }
    }
    s.x = best.x; s.y = best.y; s.z = best.z;
    if (blockedX) s.vx = 0;
    if (blockedZ) s.vz = 0;
  }

  // Vertical move. A grounded player is glued to the floor so stairs do not launch them.
  const p: Vec3 = { x: s.x, y: s.y, z: s.z };
  if (s.grounded) {
    const fall = moveAxis(w, p, height, 'y', -PLAYER.stepHeight);
    if (fall > -PLAYER.stepHeight) { s.y = p.y; s.vy = 0; } else { s.grounded = false; s.vy = 0; }
  } else {
    const dy = s.vy * dt;
    const my = moveAxis(w, p, height, 'y', dy);
    s.y = p.y;
    if (my !== dy) {
      if (dy < 0) { s.grounded = true; ev.landed = s.soft ? Math.min(9, -s.vy) : -s.vy; s.soft = false; }
      s.vy = 0;
    }
  }
}

function spreadOf(s: PlayerSim, def: WeaponDef): number {
  const sp = def.spread;
  const aimed = sp.base + (sp.ads - sp.base) * s.ads;
  const speed = Math.hypot(s.vx, s.vz);
  const moving = clamp((speed - 1.6) / (PLAYER.runSpeed * def.moveFactor - 1.6), 0, 1);
  let v = aimed + sp.move * moving * (1 - 0.35 * s.ads) + Math.min(s.recoil * sp.perShot, sp.max);
  if (!s.grounded) v += sp.air;
  else if (s.crouch > 0.5) v *= 0.75;
  return v;
}

/** Current cone half-angle, exposed for the dynamic crosshair. */
export const currentSpread = (s: PlayerSim): number => spreadOf(s, WEAPONS[heldWeapon(s)]);

/** The next kind that is still in stock, starting after `from`, or `from` itself. */
function nextNade(s: PlayerSim, from: number): 0 | 1 | 2 {
  for (let i = 1; i <= 3; i++) { const k = (from + i) % 3; if (s.nades[k]! > 0) return k as 0 | 1 | 2; }
  return from as 0 | 1 | 2;
}

function stepNades(s: PlayerSim, cmd: Cmd, flags: StepFlags, pressed: number, ev: StepEvents): void {
  if (s.throwT > 0) {
    const was = s.throwT;
    s.throwT = was - TICK_DT > EPS ? was - TICK_DT : 0;
    if (was > THROW.release + EPS && s.throwT <= THROW.release + EPS && s.nades[s.nade] > 0) {
      s.nades[s.nade]--;
      ev.threw = { nade: NADE_ORDER[s.nade]!, seq: cmd.seq, from: launch(eyeOf(s), cmd.yaw, cmd.pitch, s.vx, s.vz) };
    }
    if (s.throwT === 0 && s.nades[s.nade] === 0) s.nade = nextNade(s, s.nade);
    return;
  }
  if (pressed & Btn.NadeNext) { const k = nextNade(s, s.nade); ev.nadeSwitched = k !== s.nade; s.nade = k; }
  if (!(pressed & Btn.Nade) || !flags.canShoot || flags.busy) return;
  if (s.nades[s.nade] === 0) s.nade = nextNade(s, s.nade);
  if (s.nades[s.nade] === 0) return;
  s.throwT = THROW.seconds; s.reload = 0;
  ev.throwStarted = NADE_ORDER[s.nade]!;
}

function stepWeapon(s: PlayerSim, cmd: Cmd, flags: StepFlags, playerIdx: number, ev: StepEvents): void {
  const dt = TICK_DT;
  const b = cmd.buttons;

  const wish = b & Btn.Slot1 ? 0 : b & Btn.Slot2 ? 1 : b & Btn.Slot3 ? 2 : s.slot;
  if (wish !== s.slot && slotWeapon(s, wish)) {
    s.rest[s.slot] = Math.max(0, s.cooldown);
    s.slot = wish as 0 | 1 | 2;
    s.draw = WEAPONS[heldWeapon(s)].drawTime;
    s.reload = 0; s.recoil = 0; s.ads = 0;
    s.cooldown = s.rest[s.slot];
    ev.switched = true;
  }
  const id = heldWeapon(s);
  const def = WEAPONS[id];
  const gun = s.slot < 2;
  const k = s.slot as 0 | 1;

  s.cooldown = Math.max(-dt, s.cooldown - dt);
  for (let i = 0; i < 3; i++) s.rest[i] = Math.max(0, s.rest[i]! - dt);
  // Thresholds leave room for the float32 trip through a snapshot, so both ends act on the same tick.
  s.draw = s.draw - dt > EPS ? s.draw - dt : 0;

  // Recoil settles back towards the player's own aim, slowly while an automatic is still firing.
  const idle = s.cooldown <= -dt + EPS;
  const settle = Math.exp(-def.recoil.recover * (def.auto && !idle ? 0.35 : 1) * dt);
  s.punchPitch *= settle; s.punchYaw *= settle;
  if (idle) s.recoil = Math.max(0, s.recoil - dt * 14);

  const wantAds = gun && (b & Btn.Ads) !== 0 && s.draw === 0 && s.reload === 0 && !flags.busy && s.throwT === 0
    && !(def.ads.scope && s.cooldown > 0.9);
  s.ads = clamp(s.ads + ((wantAds ? 1 : -1) * dt) / def.ads.time, 0, 1);

  if (s.reload > 0) {
    s.reload -= dt * (s.haste > 0 ? OVERDRIVE.reload : 1);
    if (s.reload <= EPS) {
      s.reload = 0;
      if (def.perShell) {
        s.mag[k]++; s.reserve[k]--;
        ev.shellLoaded = true;
        if (s.mag[k] < def.mag && s.reserve[k] > 0) s.reload = def.reloadTime;
      } else {
        const take = Math.min(def.mag - s.mag[k], s.reserve[k]);
        s.mag[k] += take; s.reserve[k] -= take;
      }
    }
  }

  const fire = (b & Btn.Fire) !== 0;
  const heavy = !gun && (b & Btn.Ads) !== 0;
  const pressed = fire && !s.triggerHeld;
  // Coming out of a sprint or a throw, a click waits for the weapon to come up instead of being lost.
  const lowered = s.sprint > SPRINT.fireBelow || s.throwT > 0;
  s.triggerHeld = fire && !(lowered && pressed);
  const ready = s.cooldown <= EPS && s.draw === 0 && !flags.busy && s.throwT === 0;

  if (gun && s.reload === 0 && ready) {
    const wantReload = (b & Btn.Reload) !== 0 || (pressed && s.mag[k] === 0);
    if (wantReload && s.mag[k] < def.mag && s.reserve[k] > 0) {
      s.reload = def.reloadTime + (def.perShell ? 0.25 : 0);
      ev.reloadStarted = true;
    }
  }

  const trigger = gun ? (def.auto ? fire : pressed) : fire || heavy;
  if (!trigger || !flags.canShoot || !ready || lowered) return;
  if (gun) {
    if (s.reload > 0) {
      // A shotgun reload can be cut short to fire.
      if (def.perShell && s.mag[k] > 0) s.reload = 0; else return;
    }
    if (s.mag[k] === 0) { if (pressed) ev.dryFire = true; return; }
    s.mag[k]--;
  }

  const interval = !gun && heavy ? KNIFE_HEAVY.cooldown : 60 / def.rpm;
  const spread = spreadOf(s, def);
  ev.shot = {
    weapon: id, heavy, spread,
    seed: shotSeed(playerIdx, cmd.seq),
    yaw: cmd.yaw + s.punchYaw,
    pitch: clamp(cmd.pitch + s.punchPitch, -1.55, 1.55),
    eye: eyeOf(s),
  };
  s.cooldown = Math.max(s.cooldown, -dt) + interval;

  const pat = def.recoil.pattern;
  const step = Math.floor(s.recoil);
  // Past the end of the pattern, its last few entries repeat.
  const tail = Math.min(6, pat.length);
  const [kp, ky] = pat[step < pat.length ? step : pat.length - tail + ((step - pat.length) % tail)]!;
  const steady = (1 - 0.25 * s.ads) * (s.crouch > 0.5 ? 0.8 : 1);
  s.punchPitch += def.recoil.pitch * kp * steady;
  s.punchYaw -= def.recoil.yaw * ky * steady;
  s.recoil = Math.min(60, s.recoil + 1);
}

/** Advance one player by exactly one tick. Mutates `s` and returns what happened. */
export function stepPlayer(
  w: CollisionWorld, s: PlayerSim, cmd: Cmd, flags: StepFlags, playerIdx: number,
): StepEvents {
  const ev = newEvents(), down = edgeBits(cmd.buttons), fresh = down & ~s.held;
  const pressed = EDGE.reduce((n, b, i) => n | (fresh & (1 << i) ? b : 0), 0);
  s.held = down;
  stepMovement(w, s, cmd, flags, pressed, ev);
  stepNades(s, cmd, flags, pressed, ev);
  stepWeapon(s, cmd, flags, playerIdx, ev);
  return ev;
}

/** Pellet directions for a shot. Pure, so every client can redraw a remote shot from its seed. */
export function pelletDirs(yaw: number, pitch: number, spread: number, seed: number, pellets: number): Vec3[] {
  const f = viewDir(yaw, pitch);
  const right = { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
  const up = {
    x: right.y * f.z - right.z * f.y,
    y: right.z * f.x - right.x * f.z,
    z: right.x * f.y - right.y * f.x,
  };
  const rand = rng(seed);
  const out: Vec3[] = [];
  for (let i = 0; i < pellets; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * spread;
    const cx = Math.cos(a) * r, cy = Math.sin(a) * r;
    const d = {
      x: f.x + right.x * cx + up.x * cy,
      y: f.y + right.y * cx + up.y * cy,
      z: f.z + right.z * cx + up.z * cy,
    };
    const len = Math.hypot(d.x, d.y, d.z);
    out.push({ x: d.x / len, y: d.y / len, z: d.z / len });
  }
  return out;
}
