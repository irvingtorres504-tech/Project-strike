/**
 * Which key does what. A binding is a physical key (`KeyboardEvent.code`), so it means the same place on every
 * keyboard layout, or one of `Mouse0`-`Mouse4`, `WheelUp` and `WheelDown`.
 */
export type ActionId =
  | 'forward' | 'back' | 'left' | 'right' | 'jump' | 'sprint' | 'crouch' | 'walk'
  | 'fire' | 'ads' | 'reload' | 'nade' | 'nadeNext' | 'ability' | 'power'
  | 'slot1' | 'slot2' | 'slot3' | 'lastSlot' | 'nextSlot' | 'prevSlot' | 'use' | 'drop'
  | 'loadout' | 'scoreboard';

/** A main and an alternative key. An empty string means none. */
export type Binding = [string, string];
export type Binds = Record<ActionId, Binding>;

export const ACTION_GROUPS: { title: string; actions: [ActionId, string][] }[] = [
  {
    title: 'Movement',
    actions: [
      ['forward', 'Forward'], ['back', 'Back'], ['left', 'Left'], ['right', 'Right'], ['jump', 'Jump'], ['sprint', 'Sprint'],
      ['crouch', 'Crouch'], ['walk', 'Walk quietly'],
    ],
  },
  {
    title: 'Combat',
    actions: [
      ['fire', 'Fire'], ['ads', 'Aim down sights'], ['reload', 'Reload'], ['nade', 'Throw grenade'], ['nadeNext', 'Change grenade'],
      ['ability', 'Streak ability'], ['power', 'Crate power'],
    ],
  },
  {
    title: 'Weapons and objects',
    actions: [
      ['slot1', 'Primary weapon'], ['slot2', 'Secondary weapon'], ['slot3', 'Knife'], ['lastSlot', 'Last weapon'], ['nextSlot', 'Next weapon'],
      ['prevSlot', 'Previous weapon'], ['use', 'Use, pick up, plant, defuse'], ['drop', 'Drop weapon or charge'],
    ],
  },
  { title: 'Match', actions: [['loadout', 'Choose loadout'], ['scoreboard', 'Scoreboard']] },
];
export const ACTION_NAME = Object.fromEntries(ACTION_GROUPS.flatMap((g) => g.actions)) as Record<ActionId, string>;

export const DEFAULT_BINDS: Binds = {
  forward: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  jump: ['Space', ''], sprint: ['ShiftLeft', 'ShiftRight'], crouch: ['KeyC', ''], walk: ['KeyV', ''],
  fire: ['Mouse0', ''], ads: ['Mouse2', ''], reload: ['KeyR', ''], nade: ['KeyF', ''], nadeNext: ['KeyT', ''], ability: ['KeyX', ''], power: ['KeyZ', ''],
  slot1: ['Digit1', ''], slot2: ['Digit2', ''], slot3: ['Digit3', ''], lastSlot: ['KeyQ', ''], nextSlot: ['WheelDown', ''], prevSlot: ['WheelUp', ''],
  use: ['KeyE', ''], drop: ['KeyG', ''],
  loadout: ['KeyB', ''], scoreboard: ['Tab', ''],
};

const CODE = /^(Key[A-Z]|Digit\d|Numpad\w+|F\d{1,2}|Arrow(Up|Down|Left|Right)|Mouse[0-4]|Wheel(Up|Down)|(?!Mouse|Wheel)[A-Z][A-Za-z]+\d?)$/;
/** Keys that belong to the operating system, or that the keyboard does not identify. */
const SYSTEM = /^(Unidentified|Meta|OS|Audio|Media|Browser|Launch|Power|Sleep|WakeUp)/;
/** Escape always pauses: the browser takes it to let go of the mouse. */
export const bindable = (code: string): boolean => code !== 'Escape' && code.length < 24 && CODE.test(code) && !SYSTEM.test(code);

/** Saved bindings with anything unknown or damaged replaced by the default. No key is left doing two things. */
export function cleanBinds(raw: unknown): Binds {
  const from = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const ids = Object.keys(DEFAULT_BINDS) as ActionId[], out = {} as Binds, taken = new Set<string>();
  const put = (id: ActionId, pair: readonly string[]): void => {
    out[id] = pair.map((c) => { if (!c || taken.has(c)) return ''; taken.add(c); return c; }) as Binding;
  };
  const saved = (v: unknown): v is Binding => Array.isArray(v) && v.length === 2 && v.every((c) => c === '' || (typeof c === 'string' && bindable(c)));
  // What the player chose goes first: a default only gets the keys that are still free.
  for (const id of ids) { const v = from[id]; if (saved(v)) put(id, v); }
  for (const id of ids) if (!out[id]) put(id, DEFAULT_BINDS[id]);
  return out;
}

/** Give a key to an action. A key does one thing, so whoever had it loses it; `took` says who that was. */
export function rebind(binds: Binds, action: ActionId, place: 0 | 1, code: string): { binds: Binds; took: ActionId | null } {
  let took: ActionId | null = null;
  const out = Object.fromEntries((Object.entries(binds) as [ActionId, Binding][]).map(([id, pair]) => {
    const next: Binding = [...pair];
    if (code) next.forEach((c, i) => { if (c === code && !(id === action && i === place)) { next[i] = ''; if (id !== action) took = id; } });
    if (id === action) next[place] = code;
    return [id, next];
  })) as Binds;
  return { binds: out, took };
}

const NAMES: Record<string, string> = {
  Mouse0: 'Left click', Mouse1: 'Middle click', Mouse2: 'Right click', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5', WheelUp: 'Wheel up', WheelDown: 'Wheel down',
  Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'Right Shift', ControlLeft: 'Ctrl', ControlRight: 'Right Ctrl', AltLeft: 'Alt', AltRight: 'Right Alt',
  ArrowUp: 'Up arrow', ArrowDown: 'Down arrow', ArrowLeft: 'Left arrow', ArrowRight: 'Right arrow', Escape: 'Esc', CapsLock: 'Caps Lock', Backquote: '`', Minus: '-', Equal: '=',
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', IntlBackslash: '<',
  PageUp: 'Page Up', PageDown: 'Page Down', NumLock: 'Num Lock', ScrollLock: 'Scroll Lock',
  NumpadAdd: 'Num +', NumpadSubtract: 'Num -', NumpadMultiply: 'Num *', NumpadDivide: 'Num /', NumpadDecimal: 'Num .',
};

/** What is printed on the letter and symbol keys of this keyboard, in browsers that can tell. */
let printed: { get(code: string): string | undefined } | null = null;
type LayoutSource = { keyboard?: { getLayoutMap?: () => Promise<NonNullable<typeof printed>> } };
void (globalThis.navigator as LayoutSource | undefined)?.keyboard?.getLayoutMap?.().then((m) => { printed = m; }, () => {});

/** Short name of a key, as shown in the menus and prompts. */
export function codeLabel(code: string): string {
  const own = /^(Digit|Numpad)/.test(code) ? undefined : printed?.get(code)?.trim();
  if (own) { const big = own.toUpperCase(); return big.length === own.length ? big : own; }
  return NAMES[code] ?? code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ');
}
/** The key to show for an action: its first binding, or a dash when it has none. */
export const bindLabel = (binds: Binds, action: ActionId): string => { const [a, b] = binds[action]; return a || b ? codeLabel(a || b) : '–'; };
