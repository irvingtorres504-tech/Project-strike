import { useId, useState, type ReactNode } from 'react';
import { ABILITIES, ABILITY_ORDER, PRIMARIES, SECONDARIES, STREAK_KILLS, WEAPONS, type AbilityId, type GunId } from '@strike/shared';
import { uiSound } from '../audio/engine.ts';
import { actions } from '../net/connection.ts';
import { useSettings } from '../state/settings.ts';
import { Icon } from './icons.tsx';
import { cx, Key } from './kit.tsx';
import { WeaponArt } from './thumbs.tsx';

/** One of several exclusive tiles. Real radio buttons, so the arrow keys move between them. */
function Tile<T extends string>({ id, group, chosen, onPick, onPeek, testId, className, children }:
  { id: T; group: string; chosen: boolean; onPick: (id: T) => void; onPeek: (id: T | null) => void; testId: string; className?: string; children: ReactNode }) {
  return (
    <label data-testid={testId} onPointerEnter={() => { uiSound.hover(); onPeek(id); }} onPointerLeave={() => onPeek(null)}
      className={cx('relative min-w-0 border-2 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-strike', chosen ? 'border-strike bg-raise' : 'border-line bg-plate hover:border-mute', className)}>
      <input type="radio" name={group} checked={chosen} onChange={() => { uiSound.click(); onPeek(null); onPick(id); }} className="absolute inset-0 cursor-pointer opacity-0" />
      {children}
      {chosen && <span className="absolute -top-0.5 -right-0.5 grid size-4 place-items-center bg-strike text-ink"><Icon id="check" className="size-2.5" /></span>}
    </label>
  );
}

function Bar({ label, share }: { label: string; share: number }) {
  return (
    <div className="grid grid-cols-[3.6rem_1fr] items-center gap-2 text-xs text-mute">
      {label}<span className="h-1 bg-line"><span className="block h-full bg-bone" style={{ width: `${Math.max(5, Math.min(100, share * 100))}%` }} /></span>
    </div>
  );
}

/** A row of guns, with everything about the chosen one, or the one under the mouse, below it. */
function Guns({ title, ids, value, onPick, columns, className, wide, extra }: { title: string; ids: GunId[]; value: GunId; onPick: (id: GunId) => void; columns: string; className?: string; wide?: boolean; extra?: string }) {
  const group = useId(), [peek, setPeek] = useState<GunId | null>(null), w = WEAPONS[peek ?? value];
  return (
    <fieldset className={cx('min-w-0', className)}>
      <legend className="mb-2 flex w-full items-end justify-between gap-4"><span className="font-cond text-xl leading-none font-bold">{title}</span>{extra && <span className="text-sm leading-none text-mute">{extra}</span>}</legend>
      <div className={cx('grid gap-2', columns)}>
        {ids.map((id) => (
          <Tile key={id} id={id} group={group} chosen={id === value} onPick={onPick} onPeek={setPeek} testId={`weapon-${id}`} className="px-1 pt-2 pb-1.5 text-center">
            <WeaponArt id={id} full className="mx-auto block h-9 w-full" />
            <span className="mt-1 block truncate font-cond text-base leading-tight font-bold">{WEAPONS[id].name}</span>
            <span className="block truncate font-cond text-[0.8rem] leading-tight text-mute">{WEAPONS[id].kind}</span>
          </Tile>
        ))}
      </div>
      <div className={cx('mt-2 grid items-start gap-x-6 gap-y-1.5 text-sm', wide && '@3xl:grid-cols-[minmax(0,1fr)_22rem]')}>
        <p className="min-h-10 leading-snug"><b className="font-semibold">{w.name}.</b> {w.blurb} <span className="text-mute">{w.mag} rounds.</span></p>
        <div className="grid grid-cols-2 gap-x-5 gap-y-1 pt-0.5">
          <Bar label="Damage" share={(w.damage * w.pellets) / 130} /><Bar label="Fire rate" share={w.rpm / 980} />
          {/* The share of its damage a bullet still does 30 metres away. */}
          <Bar label="Range" share={w.falloff ** 3} /><Bar label="Mobility" share={(w.moveFactor - 0.7) / 0.3} />
        </div>
      </div>
    </fieldset>
  );
}

const KILLS = ['No kills', 'One kill', 'Two kills', 'Three kills', 'Four kills', 'Five kills'][STREAK_KILLS] ?? `${STREAK_KILLS} kills`;

function Abilities({ value, onPick }: { value: AbilityId; onPick: (id: AbilityId) => void }) {
  const group = useId(), [peek, setPeek] = useState<AbilityId | null>(null), a = ABILITIES[peek ?? value];
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 font-cond text-xl leading-none font-bold">Streak ability</legend>
      <div className="grid grid-cols-3 gap-2">
        {ABILITY_ORDER.map((id) => (
          <Tile key={id} id={id} group={group} chosen={id === value} onPick={onPick} onPeek={setPeek} testId={`ability-${id}`} className="flex h-11 items-center gap-1.5 px-1.5">
            <span style={{ color: ABILITIES[id].color }}><Icon id={id} className="block size-6" /></span>
            <span className="truncate font-cond text-base leading-tight font-bold">{ABILITIES[id].name}</span>
          </Tile>
        ))}
      </div>
      <div className="mt-2 text-sm">
        <p className="min-h-10 leading-snug"><b className="font-semibold" style={{ color: a.color }}>{a.name}.</b> {a.blurb}</p>
        <p className="mt-1 text-mute" data-testid="ability-how">{KILLS} charge it. Press <Key a="ability" /> in the match.</p>
      </div>
    </fieldset>
  );
}

/** Everything the player brings to a match. Each choice is sent as it is made. */
export function LoadoutPicker() {
  const primary = useSettings((s) => s.primary), secondary = useSettings((s) => s.secondary), ability = useSettings((s) => s.ability);
  return (
    <div className="@container">
      <div className="grid gap-x-8 gap-y-4 @3xl:grid-cols-2">
        <Guns title="Primary weapon" ids={PRIMARIES} value={primary} onPick={(id) => void actions.loadout({ primary: id as typeof primary })} columns="grid-cols-3 @lg:grid-cols-4 @3xl:grid-cols-7" className="@3xl:col-span-2" wide extra="You also carry a knife and one grenade of each kind." />
        <Guns title="Secondary weapon" ids={SECONDARIES} value={secondary} onPick={(id) => void actions.loadout({ secondary: id as typeof secondary })} columns="grid-cols-3" />
        <Abilities value={ability} onPick={(id) => void actions.loadout({ ability: id })} />
      </div>
    </div>
  );
}
