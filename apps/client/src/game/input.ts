import { Btn } from '@strike/shared';
import { app, setApp } from '../state/app.ts';
import type { ActionId } from '../state/binds.ts';
import { setHud, useHud } from '../state/hud.ts';
import { settings, useSettings } from '../state/settings.ts';

/** Actions that are buttons of the simulation, down for as long as their key is. */
const HOLD: Partial<Record<ActionId, number>> = {
  forward: Btn.Forward, back: Btn.Back, left: Btn.Left, right: Btn.Right, jump: Btn.Jump, sprint: Btn.Sprint, crouch: Btn.Crouch, walk: Btn.Walk,
  fire: Btn.Fire, ads: Btn.Ads, reload: Btn.Reload, nade: Btn.Nade, nadeNext: Btn.NadeNext, ability: Btn.Ability, power: Btn.Power,
  use: Btn.Use, drop: Btn.Drop,
};
const SLOTS = [Btn.Slot1, Btn.Slot2, Btn.Slot3] as const, ANY_SLOT = Btn.Slot1 | Btn.Slot2 | Btn.Slot3;

/** Keyboard and mouse state, active only while the pointer is captured. What each key does comes from the settings. */
class Input {
  yaw = 0;
  pitch = 0;
  /** Accumulated mouse motion since the last frame, for weapon sway. */
  dx = 0;
  dy = 0;
  /** Current zoom divider, set by the camera so aiming slows with magnification. */
  zoom = 1;
  onPrimaryClick: (() => void) | null = null;
  /** Everything down right now, by physical key or mouse button. `held` is worked out from it. */
  private readonly down = new Set<string>();
  private actions = new Map<string, ActionId>();
  private held = 0;
  private tap = 0;
  /** Sprint and crouch switched on by a press, for players who prefer not to hold them. */
  private latched = 0;
  /** The scoreboard was opened with the wheel, which cannot be held. */
  private board = false;
  private lastSlot = 1;
  private wheel = { code: '', at: -1e9 };
  private capturedAt = -1e9;
  private element: HTMLElement | null = null;

  constructor() {
    this.remap();
    useSettings.subscribe((s, was) => { if (s.binds !== was.binds || s.toggleSprint !== was.toggleSprint || s.toggleCrouch !== was.toggleCrouch) this.remap(); });
    useHud.subscribe((s, was) => {
      // Watching the slot itself covers guns that were dropped or picked up as well as the keys.
      if (s.slot !== was.slot) this.lastSlot = was.slot;
      if (was.alive && !s.alive) this.latched = 0;
    });
  }

  attach(el: HTMLElement): () => void {
    this.element = el;
    const ac = new AbortController();
    const on = { signal: ac.signal };
    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === el;
      setApp({ locked });
      if (locked) this.capturedAt = performance.now();
      else {
        this.release();
        // Escape leaves pointer lock in every browser, so losing it is the pause key.
        if (app().screen === 'playing' && app().overlay === 'none' && !useHud.getState().result) setApp({ overlay: 'pause' });
      }
    }, on);
    window.addEventListener('keydown', (e) => this.key(e, true), on);
    window.addEventListener('keyup', (e) => this.key(e, false), on);
    window.addEventListener('blur', () => this.release(), on);
    document.addEventListener('mousemove', (e) => this.move(e), on);
    document.addEventListener('mousedown', (e) => this.mouse(e, true), on);
    document.addEventListener('mouseup', (e) => this.mouse(e, false), on);
    // Not passive: with Ctrl held, a turn of the wheel would zoom the page.
    document.addEventListener('wheel', (e) => this.turn(e), { ...on, passive: false });
    document.addEventListener('auxclick', (e) => { if (this.active) e.preventDefault(); }, on);
    document.addEventListener('contextmenu', (e) => { if (app().screen === 'playing') e.preventDefault(); }, on);
    return () => ac.abort();
  }

  get active(): boolean { return document.pointerLockElement !== null && document.pointerLockElement === this.element; }

  /** Ask for the pointer. Browsers refuse for a moment after Escape, so retry once. */
  async capture(): Promise<void> {
    if (!this.element || this.active) return;
    for (let attempt = 0; attempt < 2; attempt++) {
      try { await this.element.requestPointerLock(); return; } catch { await new Promise((r) => setTimeout(r, 1300)); }
      if (app().overlay !== 'none' || app().screen !== 'playing') return;
    }
  }

  release(): void { this.down.clear(); this.tap = 0; this.latched = 0; this.board = false; this.refresh(); }

  /** Buttons for one simulation tick. Taps last exactly one tick even if released sooner. */
  sample(): number {
    if (!this.active) return 0;
    const b = this.held | this.latched | this.tap;
    this.tap = 0;
    return b;
  }

  /** Read the bindings again. Keys that are down keep only what they still mean. */
  private remap(): void {
    this.actions = new Map((Object.entries(settings().binds) as [ActionId, string[]][]).flatMap(([id, keys]) => keys.filter(Boolean).map((k): [string, ActionId] => [k, id])));
    this.tap = 0; this.latched = 0;
    this.refresh();
  }

  private toggles(a: ActionId): boolean { return (a === 'sprint' && settings().toggleSprint) || (a === 'crouch' && settings().toggleCrouch); }

  private refresh(): void {
    let held = 0, board = this.board;
    for (const code of this.down) {
      const a = this.actions.get(code);
      if (a === 'scoreboard') board = true;
      else if (a && !this.toggles(a)) held |= HOLD[a] ?? 0;
    }
    this.held = held;
    setHud({ scoreboard: board });
  }

  private press(code: string, repeat = false): void {
    if (this.down.has(code)) return;
    this.down.add(code);
    // The first thing heard of a key may be its auto-repeat, if it was already down when the pointer was captured.
    if (!repeat) this.act(code);
    this.refresh();
  }

  private lift(code: string): void {
    const running = this.held & Btn.Forward;
    this.down.delete(code);
    this.refresh();
    // A sprint left on ends with the run.
    if (running && !(this.held & Btn.Forward)) this.latched &= ~Btn.Sprint;
  }

  /** What happens at the moment of pressing. */
  private act(code: string): void {
    const a = this.actions.get(code);
    if (!a) return;
    const bit = HOLD[a] ?? 0;
    if (this.toggles(a)) this.latched ^= bit; else this.tap |= bit;
    if (a === 'fire' || a === 'ads' || a === 'crouch') this.latched &= ~Btn.Sprint;
    if (a === 'sprint' || a === 'jump') this.latched &= ~Btn.Crouch;
    switch (a) {
      case 'fire': this.onPrimaryClick?.(); break;
      case 'slot1': this.select(0); break;
      case 'slot2': this.select(1); break;
      case 'slot3': this.select(2); break;
      case 'nextSlot': this.step(1); break;
      case 'prevSlot': this.step(-1); break;
      case 'lastSlot': if (this.lastSlot !== this.slot && this.has(this.lastSlot)) this.select(this.lastSlot); else this.step(1); break;
      case 'loadout': setApp({ overlay: 'loadout' }); document.exitPointerLock(); break;
    }
  }

  /** The slot in hand, or the one already asked for during this tick. */
  private get slot(): number { const i = SLOTS.findIndex((b) => this.tap & b); return i < 0 ? useHud.getState().slot : i; }

  private has(slot: number): boolean { const h = useHud.getState(); return slot === 2 || (slot === 0 ? h.primary : h.secondary) !== null; }

  private select(slot: number): void { if (this.has(slot)) this.tap = (this.tap & ~ANY_SLOT) | SLOTS[slot]!; }

  private step(way: 1 | -1): void {
    for (let i = 1; i < 3; i++) { const s = (this.slot + way * i + 6) % 3; if (this.has(s)) { this.select(s); return; } }
  }

  private key(e: KeyboardEvent, down: boolean): void {
    if (!this.active) return;
    // Tab and Alt would move the focus to the browser even when they do nothing here.
    if (this.actions.has(e.code) || e.code === 'Tab' || e.code.startsWith('Alt')) e.preventDefault();
    if (down) this.press(e.code, e.repeat); else this.lift(e.code);
  }

  private mouse(e: MouseEvent, down: boolean): void {
    if (!this.active) return;
    // The middle button scrolls and the side ones leave the page.
    e.preventDefault();
    if (down) this.press(`Mouse${e.button}`); else this.lift(`Mouse${e.button}`);
  }

  private turn(e: WheelEvent): void {
    if (!this.active) return;
    e.preventDefault();
    if (!e.deltaY) return;
    const code = e.deltaY > 0 ? 'WheelDown' : 'WheelUp', now = performance.now();
    // Trackpads and free-spinning wheels send a stream of tiny steps: the whole stream is one turn.
    const more = e.deltaMode === 0 && Math.abs(e.deltaY) < 30 && code === this.wheel.code && now - this.wheel.at < 100;
    this.wheel = { code, at: now };
    if (more) return;
    if (this.actions.get(code) === 'scoreboard') { this.board = !this.board; this.refresh(); } else this.act(code);
  }

  private move(e: MouseEvent): void {
    if (!this.active) return;
    // Some drivers report one absurd jump as the pointer is captured. Later on, big numbers are fast flicks.
    if (performance.now() - this.capturedAt < 120 && (Math.abs(e.movementX) > 600 || Math.abs(e.movementY) > 600)) return;
    const s = settings();
    const k = 0.0021 * s.sensitivity * (this.zoom > 1.05 ? s.zoomSensitivity / this.zoom : 1);
    this.yaw -= e.movementX * k;
    this.pitch = Math.max(-1.54, Math.min(1.54, this.pitch - e.movementY * k * (s.invertY ? -1 : 1)));
    if (Math.abs(this.yaw) > 500) this.yaw %= Math.PI * 2;
    this.dx += e.movementX; this.dy += e.movementY;
  }
}

export const input = new Input();
