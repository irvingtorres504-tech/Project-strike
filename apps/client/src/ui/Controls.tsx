import { useLayoutEffect, useRef, useState } from 'react';
import { uiSound } from '../audio/engine.ts';
import { ACTION_GROUPS, ACTION_NAME, bindable, codeLabel, DEFAULT_BINDS, rebind, type ActionId } from '../state/binds.ts';
import { useSettings, type Settings } from '../state/settings.ts';
import { Icon } from './icons.tsx';
import { Button, cx, Toggle } from './kit.tsx';

interface Cell { action: ActionId; place: 0 | 1 }
interface Note { text: string; bad?: boolean; /** What to put back if the player regrets it. */ undo?: Partial<Settings> }

const PLACE = ['Main key', 'Alternative key'] as const;
const eat = (e: Event): void => { e.preventDefault(); e.stopPropagation(); };

/** The rest of a click that was just assigned must not press what lies under it, open a menu or leave the page. */
function eatClick(): void {
  const ac = new AbortController(), on = { signal: ac.signal, capture: true };
  for (const t of ['pointerup', 'mouseup', 'click', 'auxclick', 'contextmenu']) window.addEventListener(t, eat, on);
  window.addEventListener('mouseup', () => setTimeout(() => ac.abort(), 60), on);
  // Whatever is pressed next is a click of its own.
  window.addEventListener('pointerdown', () => ac.abort(), on);
}

/** Every action with its two keys. `onHold` says when the window has to leave the keyboard alone. */
export function Controls({ onHold }: { onHold: (on: boolean) => void }) {
  const { binds, toggleSprint, toggleCrouch, set } = useSettings();
  const [cell, setCell] = useState<Cell | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const hold = useRef(onHold); hold.current = onHold;

  // Before the next event, not some time after: the key that follows an answer already belongs to the window.
  useLayoutEffect(() => {
    if (!cell) return;
    const ac = new AbortController(), on = { signal: ac.signal, capture: true };
    hold.current(true);
    const stop = (): void => setCell(null);
    const assign = (code: string): void => {
      if (code && !bindable(code)) { setNote({ text: 'The browser or the system keeps that key for itself. Try another one.', bad: true }); return; }
      const before = useSettings.getState().binds, { binds: next, took } = rebind(before, cell.action, cell.place, code);
      set({ binds: next }); uiSound.click(); stop();
      const other = took && next[took].find(Boolean);
      setNote(!took ? null : {
        text: `${codeLabel(code)} was ${ACTION_NAME[took]}. ${other ? `That action still has ${codeLabel(other)}.` : 'That action has no key now.'}`, bad: !other, undo: { binds: before },
      });
    };
    window.addEventListener('keydown', (e) => {
      eat(e);
      if (e.repeat) return;
      // Some browsers press the focused button when Space comes back up.
      window.addEventListener('keyup', eat, { capture: true, once: true });
      if (e.code === 'Escape') stop(); else assign(e.code === 'Delete' || e.code === 'Backspace' ? '' : e.code);
    }, on);
    window.addEventListener('mousedown', (e) => {
      // A left click somewhere else is a change of mind, not an answer.
      if (e.button === 0 && !(e.target as Element).closest('[data-capturing]')) { stop(); return; }
      eat(e); eatClick(); assign(`Mouse${e.button}`);
    }, on);
    window.addEventListener('wheel', (e) => { eat(e); if (e.deltaY) assign(e.deltaY > 0 ? 'WheelDown' : 'WheelUp'); }, { ...on, passive: false });
    window.addEventListener('blur', stop, on);
    return () => { ac.abort(); hold.current(false); };
  }, [cell, set]);

  const key = (action: ActionId, place: 0 | 1) => {
    const code = binds[action][place], on = cell?.action === action && cell.place === place, bare = !binds[action].some(Boolean);
    return (
      <td key={place} className="p-0.5">
        <button type="button" data-testid={`bind-${action}-${place}`} data-capturing={on || undefined}
          aria-label={on ? `Press a key for ${ACTION_NAME[action]}` : `${ACTION_NAME[action]}. ${PLACE[place]}: ${code ? codeLabel(code) : 'none'}`}
          onClick={() => { uiSound.click(); setNote(null); setCell({ action, place }); }}
          className={cx('block h-8 w-full truncate rounded-sm border px-1.5 font-cond text-base font-semibold transition-colors',
            on ? 'border-strike bg-strike text-ink' : bare && !place ? 'border-bad/70 bg-bad/10 text-bad hover:bg-bad/20' : code ? 'border-line bg-raise hover:border-mute' : 'border-line/60 bg-ink/50 text-mute hover:border-mute')}>
          {on ? 'Press a key' : code ? codeLabel(code) : bare && !place ? 'No key' : ''}
        </button>
      </td>
    );
  };
  const table = ({ title, actions }: (typeof ACTION_GROUPS)[number]) => (
    <table key={title} className="w-full table-fixed">
      <thead>
        <tr className="text-sm text-mute"><th scope="col" className="pb-1 text-left font-cond text-xl font-bold text-bone">{title}</th><th scope="col" className="w-23 font-normal">Main</th><th scope="col" className="w-23 font-normal">Other</th></tr>
      </thead>
      <tbody>
        {actions.map(([id, name]) => (
          <tr key={id} className="border-t border-line/60">
            <th scope="row" className="py-0.5 pr-2 text-left text-sm leading-tight font-normal">{!binds[id].some(Boolean) && <Icon id="warn" className="mr-1.5 inline size-3.5 text-bad" label="No key" />}{name}</th>
            {key(id, 0)}{key(id, 1)}
          </tr>
        ))}
      </tbody>
    </table>
  );
  const [moves, fights, things, match] = ACTION_GROUPS.map(table);
  /** Both toggles belong to the controls too. */
  const reset = (): void => {
    setNote({ text: 'Default controls restored.', undo: { binds, toggleSprint, toggleCrouch } });
    set({ binds: DEFAULT_BINDS, toggleSprint: false, toggleCrouch: false });
  };
  const lost = (Object.keys(binds) as ActionId[]).filter((a) => !binds[a].some(Boolean));
  const ctrl = Object.values(binds).flat().some((c) => c.startsWith('Control'));
  return (
    <>
      <div className="sticky -top-5 z-10 -mx-6 -mt-5 mb-2 flex min-h-13 items-center gap-3 bg-plate px-6 text-sm">
        <p role="status" data-testid="controls-note" className={cell || note ? cx('font-semibold', cell ? 'text-strike' : note?.bad ? 'text-bad' : 'text-bone') : 'text-mute'}>
          {cell ? `Press a key or a mouse button, or turn the wheel. Esc cancels, Delete leaves it empty.${note ? ` ${note.text}` : ''}` : note ? note.text : 'Click a key to change it. Every action can have two.'}
        </p>
        {!cell && note?.undo && <Button size="sm" className="h-7 text-sm" data-testid="controls-undo" onClick={() => { set(note.undo!); setNote(null); }}>Undo</Button>}
        <Button look="quiet" size="sm" className="ml-auto text-mute" data-testid="controls-reset" onClick={reset}>Restore default controls</Button>
      </div>
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2 xl:grid-cols-3">
        <div className="space-y-4">{moves}{match}</div>
        <div className="space-y-4">
          {fights}
          <div className="border-t border-line pt-2">
            <Toggle label="Press once to sprint instead of holding" testId="toggle-sprint" value={toggleSprint} onChange={(v) => set({ toggleSprint: v })} />
            <Toggle label="Press once to crouch instead of holding" testId="toggle-crouch" value={toggleCrouch} onChange={(v) => set({ toggleCrouch: v })} />
          </div>
        </div>
        <div className="space-y-4">
          {things}
          {lost.length > 0 && <p className="flex gap-2 text-sm text-bad" data-testid="controls-lost"><Icon id="warn" className="mt-0.5 size-4" /><span>Without a key: {lost.map((a) => ACTION_NAME[a]).join(', ')}.</span></p>}
          {ctrl && <p className="flex gap-2 text-sm text-atk" data-testid="controls-ctrl"><Icon id="warn" className="mt-0.5 size-4" /><span>Careful with Ctrl: Ctrl plus W closes this tab, and the game cannot prevent it.</span></p>}
        </div>
      </div>
    </>
  );
}
