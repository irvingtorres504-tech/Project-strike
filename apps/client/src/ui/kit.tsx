import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { uiSound } from '../audio/engine.ts';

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

export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-4 py-1 text-sm">
      {label}
      <span className={cx('relative h-6 w-11 rounded-sm border transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-strike', value ? 'border-strike bg-strike' : 'border-line bg-ink')}>
        <input type="checkbox" role="switch" className="absolute inset-0 z-10 cursor-pointer opacity-0" checked={value} onChange={(e) => { uiSound.click(); onChange(e.target.checked); }} />
        <span className={cx('absolute top-0.5 h-4.5 w-4 rounded-[1px] transition-[left]', value ? 'left-6 bg-ink' : 'left-0.5 bg-mute')} />
      </span>
    </label>
  );
}

/** Modal surface: takes focus, keeps Tab inside and closes on Escape. */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); return; }
      if (e.key !== 'Tab' || !ref.current) return;
      const all = [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select, a[href]')];
      const first = all[0], last = all.at(-1);
      if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); before?.focus?.(); };
  }, []);
  return (
    <div className="fixed inset-0 z-40 grid animate-fade grid-rows-[minmax(0,1fr)] place-items-center bg-ink/70 p-6" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        className={cx('flex max-h-full w-full animate-rise flex-col border border-line bg-plate shadow-2xl shadow-black/60 outline-none', wide ? 'max-w-4xl' : 'max-w-md')}>
        <h2 className="shrink-0 border-b border-line px-6 py-4 text-3xl">{title}</h2>
        <div className="min-h-0 overflow-y-auto p-6">{children}</div>
      </div>
    </div>
  );
}

export const TEAM_TEXT = { attackers: 'text-atk', defenders: 'text-def', none: 'text-bone', neutral: 'text-bone' } as const;
export const TEAM_NAME = { attackers: 'Attackers', defenders: 'Defenders', none: 'Free-for-all' } as const;
export const clock = (s: number): string => (s < 0 ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
