import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { GameMode, Role } from '@strike/shared';
import { uiSound } from '../audio/engine.ts';
import { bindLabel, type ActionId } from '../state/binds.ts';
import { useSettings } from '../state/settings.ts';

export const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ');

const LOOK = {
  primary: 'cut bg-strike text-ink hover:bg-[#ff7a58] font-bold',
  plain: 'bg-raise text-bone hover:bg-line border border-line',
  quiet: 'text-bone hover:bg-bone/10',
  danger: 'bg-transparent text-bad border border-bad/50 hover:bg-bad/15',
};
const SIZE = { md: 'px-4 h-11 text-lg', lg: 'px-6 h-15 text-2xl', sm: 'px-3 h-9 text-base' };

export function Button({ look = 'plain', size = 'md', className, onClick, onPointerEnter, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { look?: keyof typeof LOOK; size?: keyof typeof SIZE }) {
  return (
    <button
      type="button"
      {...rest}
      onPointerEnter={(e) => { uiSound.hover(); onPointerEnter?.(e); }}
      onClick={(e) => { uiSound.click(); onClick?.(e); }}
      className={cx('inline-flex shrink-0 items-center justify-center gap-2 rounded-sm font-cond font-semibold whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45', LOOK[look], SIZE[size], className)}
    />
  );
}

/** The key the player has for an action, as printed on it. */
export const useKey = (a: ActionId): string => useSettings((s) => bindLabel(s.binds, a));

/** A key to press, inside a sentence. */
export function Key({ a, className }: { a: ActionId; className?: string }) {
  const label = useKey(a);
  return <kbd className={cx('mx-0.5 rounded-sm bg-bone px-1.5 font-cond font-bold whitespace-nowrap text-ink [text-shadow:none]', className)}>{label === '–' ? 'no key' : label}</kbd>;
}

/** A small set of exclusive choices, always visible. */
export function Choice<T extends string | number>({ label, value, options, onChange, disabled }:
  { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  const name = useId();
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-1.5 text-sm text-mute">{label}</legend>
      <div className="flex rounded-sm border border-line bg-ink/60">
        {options.map((o) => (
          <label key={o.value} className={cx('relative flex-1 border-l border-line px-3 py-2 text-center text-sm font-medium transition-colors first:border-l-0 has-focus-visible:outline-2 has-focus-visible:outline-strike',
            o.value === value ? 'bg-bone text-ink' : 'text-bone hover:bg-raise', disabled && 'cursor-not-allowed opacity-60')}>
            <input type="radio" name={name} className="absolute inset-0 cursor-[inherit] opacity-0" checked={o.value === value} onChange={() => { uiSound.click(); onChange(o.value); }} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Slider({ label, value, min, max, step, format, onChange }:
  { label: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[9.5rem_1fr_3.5rem] items-center gap-4">
      <label htmlFor={id} className="text-sm">{label}</label>
      <input id={id} type="range" className="range" min={min} max={max} step={step} value={value}
        style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} onChange={(e) => onChange(Number(e.target.value))} />
      <output htmlFor={id} className="nums text-right text-sm text-mute">{format(value)}</output>
    </div>
  );
}

export function Toggle({ label, value, onChange, testId }: { label: string; value: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <label className="flex items-center justify-between gap-4 py-1 text-sm" data-testid={testId}>
      {label}
      <span className={cx('relative h-6 w-11 shrink-0 rounded-sm border transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-strike', value ? 'border-strike bg-strike' : 'border-line bg-ink')}>
        <input type="checkbox" role="switch" className="absolute inset-0 z-10 cursor-pointer opacity-0" checked={value} onChange={(e) => { uiSound.click(); onChange(e.target.checked); }} />
        <span className={cx('absolute top-0.5 h-4.5 w-4 rounded-[1px] transition-[left]', value ? 'left-6 bg-ink' : 'left-0.5 bg-mute')} />
      </span>
    </label>
  );
}

/** Sections of one window. Arrow keys move between them, as in any tab list. */
export function Tabs<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const list = useRef<HTMLDivElement>(null);
  return (
    <div ref={list} role="tablist" aria-label={label} className="flex gap-1" onKeyDown={(e) => {
      const way = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!way) return;
      const i = (options.findIndex((o) => o.value === value) + way + options.length) % options.length;
      onChange(options[i]!.value); (list.current!.children[i] as HTMLElement).focus();
    }}>
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" id={`tab-${o.value}`} aria-controls={`panel-${o.value}`} aria-selected={o.value === value} tabIndex={o.value === value ? 0 : -1}
          data-testid={`${o.value}-tab`} onClick={() => { uiSound.click(); onChange(o.value); }}
          className={cx('h-10 border-b-2 px-4 font-cond text-xl font-semibold transition-colors', o.value === value ? 'border-strike text-bone' : 'border-transparent text-mute hover:text-bone')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const WIDTH = { sm: 'max-w-md', md: 'max-w-4xl', lg: 'max-w-6xl' };

/** Modal surface: takes focus, keeps Tab inside and closes on Escape. Only its middle scrolls. */
export function Dialog({ title, onClose, children, size = 'sm', head, foot, hold }: {
  title: string; onClose: () => void; children: ReactNode; size?: keyof typeof WIDTH;
  /** Beside the title. */
  head?: ReactNode;
  foot?: ReactNode;
  /** Something inside is waiting for the next key or click, whatever it is: leave them all alone. */
  hold?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose); close.current = onClose;
  const held = useRef(hold); held.current = hold;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const key = (e: KeyboardEvent): void => {
      if (held.current) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); return; }
      if (e.key !== 'Tab' || !ref.current) return;
      const all = [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select, a[href]')]
        .filter((n) => n.tabIndex >= 0 && ((n as HTMLInputElement).type !== 'radio' || (n as HTMLInputElement).checked));
      const first = all[0], last = all.at(-1);
      if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); before?.focus?.(); };
  }, []);
  return (
    <div className="fixed inset-0 z-40 grid animate-fade grid-rows-[minmax(0,1fr)] place-items-center bg-ink/70 p-6" onPointerDown={(e) => { if (e.target === e.currentTarget && !hold) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        className={cx('flex max-h-full w-full animate-rise flex-col border border-line bg-plate shadow-2xl shadow-black/60 outline-none', WIDTH[size])}>
        <header className="flex min-h-15 shrink-0 items-end justify-between gap-6 border-b border-line px-6"><h2 className="self-center text-3xl">{title}</h2>{head}</header>
        <div className="min-h-0 overflow-y-auto px-6 py-5">{children}</div>
        {foot && <footer className="flex shrink-0 items-center justify-between gap-4 border-t border-line px-6 py-3">{foot}</footer>}
      </div>
    </div>
  );
}

export const TEAM_TEXT = { attackers: 'text-atk', defenders: 'text-def', none: 'text-bone', neutral: 'text-bone', good: 'text-good', bad: 'text-bad' } as const;
export const TEAM_NAME = { attackers: 'Attackers', defenders: 'Defenders', none: 'Free-for-all' } as const;
export const MODE_NAME: Record<GameMode, string> = { bomb: 'Classic Bomb', hotspot: 'Hotspot', impostor: 'Impostor', deathmatch: 'Deathmatch' };
export const ROLE_TEXT: Record<Role, string> = { innocent: 'text-innocent', detective: 'text-detective', impostor: 'text-impostor' };
export const ROLE_FILL: Record<Role, string> = { innocent: 'bg-innocent', detective: 'bg-detective', impostor: 'bg-impostor' };
export const clock = (s: number): string => (s < 0 ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
