import { Btn } from '@strike/shared';
import { app, setApp } from '../state/app.ts';
import { setHud, useHud } from '../state/hud.ts';
import { settings } from '../state/settings.ts';

const HOLD: Record<string, number> = {
  KeyW: Btn.Forward, KeyS: Btn.Back, KeyA: Btn.Left, KeyD: Btn.Right,
  ArrowUp: Btn.Forward, ArrowDown: Btn.Back, ArrowLeft: Btn.Left, ArrowRight: Btn.Right,
  Space: Btn.Jump, ShiftLeft: Btn.Walk, ShiftRight: Btn.Walk, KeyC: Btn.Crouch,
  KeyR: Btn.Reload, KeyE: Btn.Use, KeyF: Btn.Use, KeyG: Btn.Drop,
  Digit1: Btn.Slot1, Digit2: Btn.Slot2, Digit3: Btn.Slot3,
};
const SLOTS = [Btn.Slot1, Btn.Slot2, Btn.Slot3];

/** Keyboard and mouse state, active only while the pointer is captured. */
class Input {
  yaw = 0;
  pitch = 0;
  /** Accumulated mouse motion since the last frame, for weapon sway. */
  dx = 0;
  dy = 0;
  /** Current zoom divider, set by the camera so aiming slows with magnification. */
  zoom = 1;
  onPrimaryClick: (() => void) | null = null;
  private held = 0;
  private tap = 0;
  private lastSlot = 1;
  private capturedAt = -1e9;
  private element: HTMLElement | null = null;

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
    document.addEventListener('wheel', (e) => {
      if (!this.active) return;
      const slot = useHud.getState().slot;
      this.select((slot + (e.deltaY > 0 ? 1 : 2)) % 3);
    }, { ...on, passive: true });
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

  release(): void { this.held = 0; this.tap = 0; setHud({ scoreboard: false }); }

  /** Buttons for one simulation tick. Taps last exactly one tick even if released sooner. */
  sample(): number {
    if (!this.active) return 0;
    const b = this.held | this.tap;
    this.tap = 0;
    return b;
  }

  private select(slot: number): void {
    const now = useHud.getState().slot;
    if (slot !== now) this.lastSlot = now;
    this.tap |= SLOTS[slot]!;
  }

  private key(e: KeyboardEvent, down: boolean): void {
    if (!this.active) return;
    if (e.code === 'Tab') { e.preventDefault(); setHud({ scoreboard: down }); return; }
    if (down && !e.repeat) {
      if (e.code === 'KeyQ') { this.select(this.lastSlot); return; }
      if (e.code === 'KeyB') { setApp({ overlay: 'loadout' }); document.exitPointerLock(); return; }
    }
    const bit = HOLD[e.code];
    if (bit === undefined) return;
    e.preventDefault();
    const slot = SLOTS.indexOf(bit as (typeof SLOTS)[number]);
    if (slot >= 0) { if (down && !e.repeat) this.select(slot); return; }
    if (down) { this.held |= bit; if (!e.repeat) this.tap |= bit; } else this.held &= ~bit;
  }

  private mouse(e: MouseEvent, down: boolean): void {
    if (!this.active) return;
    const bit = e.button === 0 ? Btn.Fire : e.button === 2 ? Btn.Ads : 0;
    if (!bit) return;
    if (down) { this.held |= bit; this.tap |= bit; if (bit === Btn.Fire) this.onPrimaryClick?.(); } else this.held &= ~bit;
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
