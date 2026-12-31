import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Btn } from '@strike/shared';

vi.hoisted(() => {
  const define = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); };
  const page = Object.assign(new EventTarget(), { pointerLockElement: null as unknown, exitPointerLock: () => {} });
  page.exitPointerLock = () => { page.pointerLockElement = null; page.dispatchEvent(new Event('pointerlockchange')); };
  define('document', page);
  define('window', new EventTarget());
  define('localStorage', { getItem: () => null, setItem: () => {} });
  define('location', { search: '' });
});

const { input } = await import('../src/game/input.ts');
const { app, setApp } = await import('../src/state/app.ts');
const { HUD_INITIAL, setHud, useHud } = await import('../src/state/hud.ts');
const { useSettings } = await import('../src/state/settings.ts');
const { bindable, bindLabel, cleanBinds, DEFAULT_BINDS, rebind } = await import('../src/state/binds.ts');

const el = {} as HTMLElement;
const detach = input.attach(el);
afterAll(detach);

const send = (target: EventTarget, type: string, fields: object): Event => { const e = Object.assign(new Event(type, { cancelable: true }), fields); target.dispatchEvent(e); return e; };
const down = (code: string, repeat = false) => send(window, 'keydown', { code, repeat });
const up = (code: string) => send(window, 'keyup', { code });
const click = (button: number) => send(document, 'mousedown', { button });
const unclick = (button: number) => send(document, 'mouseup', { button });
const wheel = (deltaY: number, deltaMode = 0) => send(document, 'wheel', { deltaY, deltaMode });
const lock = (): void => { Object.assign(document, { pointerLockElement: el }); document.dispatchEvent(new Event('pointerlockchange')); };
const bind = (...changes: [Parameters<typeof rebind>[1], 0 | 1, string][]): void => {
  useSettings.getState().set({ binds: changes.reduce((b, [a, place, code]) => rebind(b, a, place, code).binds, useSettings.getState().binds) });
};

beforeEach(() => {
  useSettings.getState().set({ binds: DEFAULT_BINDS, toggleSprint: false, toggleCrouch: false });
  useHud.setState({ ...HUD_INITIAL, alive: true });
  setApp({ screen: 'playing', overlay: 'none' });
  input.onPrimaryClick = null;
  lock(); input.release();
  wheel(-1000); input.sample();
});

describe('keys', () => {
  it('hold their button, and a tap lasts exactly one tick', () => {
    down('KeyW');
    expect([input.sample(), input.sample()]).toEqual([Btn.Forward, Btn.Forward]);
    up('KeyW');
    expect(input.sample()).toBe(0);
    down('KeyF'); up('KeyF');
    expect([input.sample(), input.sample()]).toEqual([Btn.Nade, 0]);
  });

  it('cover every button of the simulation with the default bindings', () => {
    for (const code of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space', 'KeyV', 'KeyC', 'KeyR', 'KeyE', 'Digit1', 'KeyG', 'ShiftLeft', 'KeyF', 'KeyT', 'KeyX', 'KeyZ']) down(code);
    click(0); click(2);
    let all = input.sample();
    down('Digit2'); all |= input.sample(); down('Digit3'); all |= input.sample();
    expect(all).toBe(Object.values(Btn).reduce((a, b) => a | b, 0));
  });

  it('either key of an action works, and letting go of one while the other is down keeps it going', () => {
    down('KeyW'); down('ArrowUp'); input.sample();
    up('KeyW');
    expect(input.sample()).toBe(Btn.Forward);
    up('ArrowUp');
    expect(input.sample()).toBe(0);
    down('ArrowUp');
    expect(input.sample()).toBe(Btn.Forward);
  });

  it('auto-repeat is not another press, but a key held since before the capture still counts as held', () => {
    down('KeyR'); input.sample(); down('KeyR', true); up('KeyR');
    expect(input.sample()).toBe(0);
    down('KeyW', true);
    expect(input.sample()).toBe(Btn.Forward);
    down('Digit2', true);
    expect(input.sample()).toBe(Btn.Forward);
  });

  it('are let go when the window or the pointer is lost', () => {
    down('KeyW'); down('Tab');
    expect(useHud.getState().scoreboard).toBe(true);
    window.dispatchEvent(new Event('blur'));
    expect([input.sample(), useHud.getState().scoreboard]).toEqual([0, false]);
    down('KeyD');
    document.exitPointerLock();
    expect([input.sample(), app().overlay]).toEqual([0, 'pause']);
    lock();
    expect(input.sample()).toBe(0);
  });

  it('do not reach the browser while playing if the game uses them', () => {
    bind(['power', 0, 'F5'], ['walk', 0, 'AltLeft'], ['crouch', 0, 'Mouse3']);
    for (const code of ['Tab', 'Space', 'AltLeft', 'F5']) expect([code, down(code).defaultPrevented, up(code).defaultPrevented]).toEqual([code, true, true]);
    for (const b of [1, 3, 4]) expect([b, click(b).defaultPrevented, unclick(b).defaultPrevented]).toEqual([b, true, true]);
    expect(down('F11').defaultPrevented).toBe(false);
    document.exitPointerLock();
    for (const code of ['Tab', 'Space', 'F5']) expect(down(code).defaultPrevented).toBe(false);
  });

  it('open the loadout and the scoreboard', () => {
    down('Tab');
    expect(useHud.getState().scoreboard).toBe(true);
    up('Tab');
    expect(useHud.getState().scoreboard).toBe(false);
    down('KeyB');
    expect(app().overlay).toBe('loadout');
    expect(input.active).toBe(false);
  });

  it('report the fire key, which also changes who is being watched', () => {
    let n = 0; input.onPrimaryClick = () => { n++; };
    click(0); unclick(0);
    bind(['fire', 0, 'KeyK']);
    click(0); unclick(0); down('KeyK');
    expect(n).toBe(2);
  });
});

describe('changed bindings', () => {
  it('apply at once and leave nothing stuck', () => {
    down('KeyW'); down('KeyD'); input.sample();
    bind(['forward', 0, 'KeyI']);
    expect(input.sample()).toBe(Btn.Right);
    up('KeyW'); up('KeyD');
    expect(input.sample()).toBe(0);
    down('KeyI');
    expect(input.sample()).toBe(Btn.Forward);
    up('KeyI'); down('KeyW');
    expect(input.sample()).toBe(0);
  });

  it('put any action on any mouse button or on the wheel', () => {
    bind(['nade', 0, 'Mouse1'], ['use', 1, 'Mouse4'], ['jump', 1, 'WheelUp'], ['sprint', 0, 'Mouse0'], ['fire', 0, 'ShiftLeft']);
    click(1);
    expect(input.sample()).toBe(Btn.Nade);
    unclick(1); click(4);
    expect([input.sample(), input.sample()]).toEqual([Btn.Use, Btn.Use]);
    unclick(4); wheel(-120);
    expect([input.sample(), input.sample()]).toEqual([Btn.Jump, 0]);
    click(0); down('ShiftLeft');
    expect([input.sample(), input.sample()]).toEqual([Btn.Sprint | Btn.Fire, Btn.Sprint | Btn.Fire]);
  });
});

describe('weapon slots', () => {
  const pick = (go: () => void): number => { go(); return [Btn.Slot1, Btn.Slot2, Btn.Slot3].indexOf(input.sample() as never); };

  it('the wheel goes round, two turns in one frame go two steps', () => {
    expect(pick(() => wheel(120))).toBe(1);
    expect(pick(() => wheel(-120))).toBe(2);
    expect(pick(() => { wheel(120); wheel(120); })).toBe(2);
    // Firefox counts lines instead of pixels.
    expect(pick(() => { wheel(3, 1); wheel(3, 1); })).toBe(2);
  });

  it('a stream of tiny wheel steps is a single turn', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    expect(pick(() => { for (let i = 0; i < 12; i++) { wheel(8); vi.advanceTimersByTime(16); } })).toBe(1);
    vi.advanceTimersByTime(300);
    expect(pick(() => wheel(8))).toBe(1);
    vi.useRealTimers();
  });

  it('empty ones are skipped', () => {
    setHud({ secondary: null });
    expect(pick(() => wheel(120))).toBe(2);
    expect(pick(() => down('Digit2'))).toBe(-1);
    setHud({ slot: 2 });
    expect(pick(() => wheel(120))).toBe(0);
    expect(pick(() => wheel(-120))).toBe(0);
    setHud({ primary: null });
    expect(pick(() => wheel(120))).toBe(-1);
    expect(pick(() => down('KeyQ'))).toBe(-1);
  });

  it('the last weapon is the one held before, also after dropping it', () => {
    setHud({ slot: 2 }); setHud({ slot: 1 });
    expect(pick(() => { down('KeyQ'); up('KeyQ'); })).toBe(2);
    // The sidearm was dropped: the knife came out by itself, and there is nothing to go back to but the rifle.
    setHud({ slot: 2, secondary: null });
    expect(pick(() => down('KeyQ'))).toBe(0);
  });
});

describe('press once instead of holding', () => {
  beforeEach(() => useSettings.getState().set({ toggleSprint: true, toggleCrouch: true }));
  const tap = (code: string): void => { down(code); up(code); };

  it('sprint goes on until pressed again, or until the player stops, aims or fires', () => {
    down('KeyW'); tap('ShiftLeft');
    expect([input.sample(), input.sample()]).toEqual([Btn.Forward | Btn.Sprint, Btn.Forward | Btn.Sprint]);
    tap('ShiftRight');
    expect(input.sample()).toBe(Btn.Forward);
    tap('ShiftLeft'); up('KeyW'); down('KeyW');
    expect(input.sample()).toBe(Btn.Forward);
    tap('ShiftLeft'); click(2); unclick(2); input.sample();
    expect(input.sample()).toBe(Btn.Forward);
  });

  it('crouch stays until pressed again, jumped or sprinted out of, or killed', () => {
    tap('KeyC');
    expect([input.sample(), input.sample()]).toEqual([Btn.Crouch, Btn.Crouch]);
    tap('KeyC');
    expect(input.sample()).toBe(0);
    tap('KeyC'); tap('Space'); input.sample();
    expect(input.sample()).toBe(0);
    tap('KeyC'); down('KeyW'); tap('ShiftLeft');
    expect(input.sample()).toBe(Btn.Forward | Btn.Sprint);
    tap('KeyC'); setHud({ alive: false }); setHud({ alive: true });
    expect(input.sample()).toBe(Btn.Forward);
  });

  it('going back to holding leaves nothing on', () => {
    tap('KeyC');
    useSettings.getState().set({ toggleCrouch: false });
    expect(input.sample()).toBe(0);
    down('KeyC');
    expect(input.sample()).toBe(Btn.Crouch);
    up('KeyC');
    expect(input.sample()).toBe(0);
  });
});

describe('bindings', () => {
  it('a key given to another action is taken from the one that had it', () => {
    const a = rebind(DEFAULT_BINDS, 'reload', 0, 'KeyF');
    expect([a.took, a.binds.reload, a.binds.nade]).toEqual(['nade', ['KeyF', ''], ['', '']]);
    expect(bindLabel(a.binds, 'nade')).toBe('–');
    const same = rebind(DEFAULT_BINDS, 'forward', 1, 'KeyW');
    expect([same.took, same.binds.forward]).toEqual([null, ['', 'KeyW']]);
    expect(bindLabel(same.binds, 'forward')).toBe('W');
    expect(rebind(DEFAULT_BINDS, 'jump', 0, '').binds.jump).toEqual(['', '']);
  });

  it('saved ones are repaired', () => {
    expect(cleanBinds(null)).toEqual(DEFAULT_BINDS);
    const b = cleanBinds({ jump: ['KeyJ', 'WheelUp'], fire: ['Mouse9', ''], reload: 'KeyR', use: ['KeyE'], drop: [1, 2], walk: ['Escape', ''], crouch: ['', ''], invented: ['KeyP', ''] });
    expect(b.jump).toEqual(['KeyJ', 'WheelUp']);
    expect(b.crouch).toEqual(['', '']);
    for (const id of ['fire', 'reload', 'use', 'drop', 'walk'] as const) expect(b[id]).toEqual(DEFAULT_BINDS[id]);
    expect(Object.keys(b)).toEqual(expect.arrayContaining(Object.keys(DEFAULT_BINDS)));
    expect(b).not.toHaveProperty('invented');
  });

  it('never leave one key with two actions, and the choice of the player wins over a default', () => {
    // Saved before grenades existed, with F and the wheel already in use.
    const b = cleanBinds({ use: ['KeyF', 'WheelUp'], jump: ['KeyF', 'Space'] });
    expect([b.use, b.jump, b.nade, b.prevSlot]).toEqual([['', 'WheelUp'], ['KeyF', 'Space'], ['', ''], ['', '']]);
    const used = Object.values(b).flat().filter(Boolean);
    expect(new Set(used).size).toBe(used.length);
  });

  it('refuse keys that belong to the system', () => {
    for (const code of ['Escape', 'MetaLeft', 'Unidentified', '', 'AudioVolumeUp', 'Mouse5', '<img>']) expect([code, bindable(code)]).toEqual([code, false]);
    for (const code of ['KeyA', 'F12', 'NumpadEnter', 'ControlLeft', 'CapsLock', 'Mouse4', 'WheelDown', 'IntlBackslash', 'Enter']) expect([code, bindable(code)]).toEqual([code, true]);
  });
});
