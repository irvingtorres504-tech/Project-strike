import { useRef, type CSSProperties, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ABILITIES, AEGIS, BombState, IMPOSTOR, isRoundMode, isTeamMode, NADE_ORDER, NADES, Phase, PLAYER_COLORS, POWERS, STREAK_KILLS, WEAPONS,
  type Role, type RoomState, type RosterEntry, type Team, type WeaponId,
} from '@strike/shared';
import { ROLE_NAME } from '../game/words.ts';
import { me, nameOf, useApp } from '../state/app.ts';
import { live, useHud, type FeedItem, type HudState } from '../state/hud.ts';
import type { ActionId } from '../state/binds.ts';
import { useSettings } from '../state/settings.ts';
import { HOLDER_COLOR, Radar, Reticle, useFrameLoop } from './canvas.tsx';
import { Icon, type IconId } from './icons.tsx';
import { clock, cx, Key, ROLE_FILL, TEAM_NAME, TEAM_TEXT, useKey } from './kit.tsx';
import { ranked } from './standings.ts';
import { WeaponArt } from './thumbs.tsx';

/** Part of the HUD state, so a panel only draws again when something it shows has changed. */
const usePart = <K extends keyof HudState>(...keys: K[]): Pick<HudState, K> => useHud(useShallow((s) => Object.fromEntries(keys.map((k) => [k, s[k]])) as Pick<HudState, K>));

/** A tint of smoke around the camera, on top of the scene's own fog, and the white of a flashbang. Over the world, under everything the player reads. */
function Veil() {
  const fog = useRef<HTMLDivElement>(null), flash = useRef<HTMLDivElement>(null);
  useFrameLoop(() => {
    const f = fog.current!.style, w = flash.current!.style;
    f.opacity = String(live.fogged * 0.3); f.backgroundColor = live.fogColor; f.visibility = live.fogged > 0 ? 'visible' : 'hidden';
    w.opacity = String(live.flash); w.visibility = live.flash > 0 ? 'visible' : 'hidden';
  });
  return <><div ref={fog} className="invisible absolute inset-0" data-testid="fog" /><div ref={flash} className="invisible absolute inset-0 bg-white" data-testid="flash" /></>;
}

/* ---------------- Top of the screen ---------------- */

function Pips({ players, team }: { players: RosterEntry[]; team: Team }) {
  const list = players.filter((p) => p.team === team && p.deployed);
  return (
    <div className={cx('flex gap-1', team === 'attackers' && 'flex-row-reverse')} aria-label={`${list.filter((p) => p.alive).length} ${TEAM_NAME[team]} alive`}>
      {list.map((p) => <span key={p.idx} title={p.name} className={cx('h-1.5 w-5', p.alive ? (team === 'attackers' ? 'bg-atk' : 'bg-def') : 'bg-bone/20')} />)}
    </div>
  );
}

function Timer() {
  const { phase, seconds, bomb } = usePart('phase', 'seconds', 'bomb');
  const planted = phase === Phase.Planted && bomb === BombState.Planted;
  return (
    <p className={cx('nums w-28 text-center font-cond text-4xl leading-none font-bold', phase === Phase.Live && seconds >= 0 && seconds <= 10 && 'text-strike')} data-testid="timer">
      {planted ? <span className="animate-alarm text-2xl text-strike">Armed</span> : phase === Phase.Warmup ? <span className="text-2xl">Warm-up</span> : clock(seconds) || '–'}
    </p>
  );
}

/** What everybody is waiting for, under the clock. */
function waitingFor(phase: Phase, room: RoomState): string {
  if (phase === Phase.Countdown) return 'Match starts soon';
  if (phase === Phase.Freeze) return room.mode === 'impostor' ? 'Spread out. Roles are dealt when the clock runs out' : 'Get ready';
  if (phase !== Phase.Warmup) return '';
  const here = room.players.filter((p) => p.deployed && p.connected).length;
  const what = isTeamMode(room.mode) ? 'the other team' : room.mode === 'impostor' ? `more players, ${here} of ${IMPOSTOR.minPlayers} are here` : 'another player';
  return `Waiting for ${what}. Room code ${room.code}`;
}

/** Hotspot: where the zone is, who holds it and when it moves. */
function ZonePanel({ team }: { team: Team }) {
  const { zoneName, zoneHolder, zoneMoves, inZone, phase, scoped } = usePart('zoneName', 'zoneHolder', 'zoneMoves', 'inZone', 'phase', 'scoped');
  // Through a scope it would cover the top of the picture. The mark in the world is still there.
  if (!zoneName || phase !== Phase.Live || scoped) return null;
  const mine = zoneHolder === team;
  const who = zoneHolder === 'none' ? 'Empty' : zoneHolder === 'contested' ? 'Contested' : mine ? 'Your team holds it' : 'The enemy holds it';
  const color = HOLDER_COLOR[zoneHolder];
  return (
    <div className={cx('mx-auto mt-1.5 flex h-9 w-max items-center gap-2.5 bg-ink/75 pr-3 pl-2.5 text-sm', inZone && 'outline-2 -outline-offset-2 outline-bone')} data-testid="zone">
      <span style={{ color }} className={cx(zoneHolder === 'contested' && 'animate-alarm')}><Icon id="hotspot" className="block size-5" /></span>
      <span className="font-cond text-xl leading-none font-bold">{zoneName}</span>
      <span className="font-medium" style={{ color }}>{who}</span>
      <span className={cx('nums', zoneMoves <= 10 ? 'font-semibold text-strike' : 'text-mute')}>Moves in {clock(zoneMoves)}</span>
      {inZone && <span className="bg-bone px-1.5 font-cond text-base leading-tight font-bold text-ink">You are inside</span>}
    </div>
  );
}

function TopBar() {
  const room = useApp((s) => s.room)!, myIdx = useApp((s) => s.myIdx), phase = useHud((s) => s.phase);
  const { mode, players } = room, self = players.find((p) => p.idx === myIdx), team = self?.team ?? 'none';
  const status = waitingFor(phase, room), bar = 'items-center bg-ink/75 px-4 py-2.5';
  let middle: ReactNode;
  if (mode === 'deathmatch') {
    const order = ranked(mode, players), top = order[0], mine = order.findIndex((p) => p.idx === myIdx);
    middle = (
      <div className={cx('flex gap-5', bar)}>
        <p className="w-36 truncate text-right"><span className="text-mute">Leader </span>{top?.name}</p>
        <p className="nums font-cond text-3xl font-bold">{top?.kills ?? 0}</p><Timer />
        <p className="nums font-cond text-3xl font-bold text-strike" data-testid="my-kills">{self?.kills ?? 0}</p>
        <p className="w-36 text-left"><span className="text-mute">You are </span>{mine + 1} of {order.length}</p>
      </div>
    );
  } else if (mode === 'impostor') {
    middle = (
      <div className={cx('flex gap-5', bar)}>
        <p className="nums w-32 text-right">{room.round > 0 ? <><span className="text-mute">Round </span>{room.round} of {room.goal}</> : <span className="text-mute">{room.goal} rounds</span>}</p>
        <Timer />
        <p className="nums w-32 text-left" data-testid="my-points"><span className="text-mute">Your points </span>{self?.score ?? 0}</p>
      </div>
    );
  } else {
    const side = (t: 'attackers' | 'defenders', n: number) => (
      <div className={cx('flex items-center gap-3', t === 'attackers' && 'flex-row-reverse')}>
        <div className={cx('min-w-14 text-center', mode === 'hotspot' && 'w-24')}>
          <p data-testid={`score-${t}`} className={cx('nums font-cond text-4xl leading-none font-bold', TEAM_TEXT[t])}>{n}</p>
          {mode === 'hotspot' && <div className={cx('mt-1.5 flex h-1 bg-bone/20', t === 'attackers' && 'justify-end')}><div className={t === 'attackers' ? 'bg-atk' : 'bg-def'} style={{ width: `${Math.min(100, (n / room.goal) * 100)}%` }} /></div>}
          {team !== 'none' && <p className={cx('mt-1 text-xs leading-none', team !== t && 'text-mute')}>{team === t ? 'Your team' : 'Enemy'}</p>}
        </div>
        {mode === 'bomb' && <Pips players={players} team={t} />}
      </div>
    );
    middle = <div className={cx('grid grid-cols-[1fr_auto_1fr] gap-3', bar)}>{side('attackers', room.scoreAttackers)}<Timer />{side('defenders', room.scoreDefenders)}</div>;
  }
  return (
    <div className="hudblock absolute top-5 left-1/2 -translate-x-1/2 text-center">
      {middle}
      {mode === 'hotspot' && <ZonePanel team={team} />}
      {status && <p className="hudtext mt-2 text-sm whitespace-nowrap">{status}</p>}
    </div>
  );
}

/** Kills that no gun made. */
const CAUSE_ICON = { frag: ['frag', 'Frag grenade'], fire: ['ember', 'Fire'], airstrike: ['airstrike', 'Airstrike'] } as const satisfies Partial<Record<FeedItem['weapon'], [IconId, string]>>;

export function WeaponMark({ w, big }: { w: FeedItem['weapon']; big?: boolean }) {
  if (w === 'frag' || w === 'fire' || w === 'airstrike') { const [id, label] = CAUSE_ICON[w]; return <Icon id={id} label={label} className={cx('text-strike', big ? 'size-7' : 'size-4.5')} />; }
  if (w === 'bomb' || w === 'fall') return <span className="text-mute">{w === 'bomb' ? 'charge' : 'fall'}</span>;
  // A body that somebody found: the feed says who it was, not what happened.
  if (w === 'unknown') return <Icon id="body" className="size-5 text-mute" label="Body found" />;
  return <WeaponArt id={w} className={big ? 'h-6 w-auto max-w-28' : 'h-3.5 w-auto max-w-16'} />;
}

export function HeadIcon() {
  return <svg viewBox="0 0 16 16" className="size-4 text-strike" role="img" aria-label="Headshot"><path fill="currentColor" d="M8 1a5 5 0 0 0-5 5c0 1.8.9 3.2 2 4v2h6v-2c1.1-.8 2-2.2 2-4a5 5 0 0 0-5-5Zm0 2.6L9 5.4l2 .3-1.5 1.4.4 2L8 8.1l-1.9 1 .4-2L5 5.7l2-.3ZM5.5 13v2h1.3v-1.2h2.4V15h1.3v-2Z" /></svg>;
}

function Feed() {
  const feed = useHud((s) => s.feed);
  return (
    <ul className="hudblock absolute top-5 right-5 grid justify-items-end gap-1" data-testid="feed">
      {feed.map((f) => (
        <li key={f.id} className={cx('flex h-8 animate-fade items-center gap-2.5 bg-ink/75 px-3 text-sm font-medium', f.mine && 'outline outline-strike/80')}>
          {f.killer && f.killer !== f.victim && <span className={TEAM_TEXT[f.killerTeam]}>{f.killer}{f.assist && <span className="text-mute"> + {f.assist}</span>}</span>}
          <WeaponMark w={f.weapon} />
          {f.head && <HeadIcon />}
          <span className={TEAM_TEXT[f.victimTeam]}>{f.victim}</span>
        </li>
      ))}
    </ul>
  );
}

/* ---------------- Bottom left: who you are and how you are ---------------- */

/** Impostor: the role in words, in a colour and in a shape, so it can be read without any one of them. */
function RoleBadge() {
  const { role, mates } = usePart('role', 'mates');
  const mine = PLAYER_COLORS[useApp((s) => s.myIdx)];
  if (!role) return null;
  const hint: Record<Role, string> = { innocent: 'Find out who is not', detective: 'Inspect bodies for clues', impostor: mates ? `With ${mates.split(/,\s*/).join(' and ')}` : 'You work alone' };
  return (
    <div className={cx('flex w-0 min-w-full items-center gap-3 px-4 py-2 text-ink', ROLE_FILL[role])} data-testid="role" data-role={role}>
      <Icon id={role} className="size-9" />
      <div className="min-w-0 flex-1">
        <p className="font-cond text-2xl leading-none font-extrabold">{ROLE_NAME[role]}</p>
        <p className="mt-0.5 truncate text-xs font-semibold">{hint[role]}</p>
      </div>
      {mine && <span className="flex items-center gap-1.5 self-start text-xs font-semibold">You<span className="size-3.5 rounded-full border-2 border-bone outline-2 outline-ink" style={{ background: mine.hex }} title={mine.name} /></span>}
    </div>
  );
}

const AEGIS_BLUE = ABILITIES.aegis.color;

function Vitals() {
  const { hp, armor, shielded, overshield } = usePart('hp', 'armor', 'shielded', 'overshield');
  const low = hp <= 30;
  return (
    <div className="hudblock absolute bottom-6 left-6">
      <RoleBadge />
      <div className="bg-ink/75 px-5 py-3" style={overshield > 0 ? { boxShadow: `inset 0 0 0 2px ${AEGIS_BLUE}` } : undefined}>
        <div className="flex items-end gap-6">
          <div className="w-32">
            <p className="text-xs text-mute">Health</p>
            <p className={cx('nums font-cond text-5xl leading-none font-bold', low && 'text-bad')} data-testid="hp">{hp}</p>
            <div className="mt-2 h-1.5 bg-bone/15"><div className={cx('h-full transition-[width] duration-150', low ? 'bg-bad' : 'bg-bone')} style={{ width: `${hp}%` }} /></div>
          </div>
          <div className="w-20">
            <p className="text-xs text-mute">Armor</p>
            <p className="nums font-cond text-3xl leading-none font-bold">{armor}</p>
            <div className="mt-2 h-1.5 bg-bone/15"><div className="h-full bg-def transition-[width] duration-150" style={{ width: `${armor}%` }} /></div>
          </div>
          {overshield > 0 && (
            <div className="w-20" style={{ color: AEGIS_BLUE }} data-testid="overshield">
              <p className="flex items-center gap-1 text-xs"><Icon id="aegis" className="size-3.5" />Shield</p>
              <p className="nums font-cond text-3xl leading-none font-bold">{overshield}</p>
              <div className="mt-2 h-1.5 bg-bone/15"><div className="h-full bg-current transition-[width] duration-150" style={{ width: `${Math.min(100, (overshield / AEGIS.shield) * 100)}%` }} /></div>
            </div>
          )}
        </div>
        {shielded && overshield === 0 && <p className="mt-2 text-sm text-def">Spawn protection</p>}
      </div>
    </div>
  );
}

/* ---------------- Bottom right: the weapon ---------------- */

/** A key next to the thing it brings out. */
function Hint({ a, className }: { a: ActionId; className?: string }) {
  const label = useKey(a);
  return <span className={cx('nums truncate font-cond text-sm leading-none font-semibold', className)}>{label === '–' ? '' : label}</span>;
}

function Ammo() {
  const { slot, primary, secondary, mag, reserve, reload, carrying } = usePart('slot', 'primary', 'secondary', 'mag', 'reserve', 'reload', 'carrying');
  const slots: (WeaponId | null)[] = [primary, secondary, 'knife'], def = WEAPONS[slots[slot] ?? 'knife'], low = mag >= 0 && mag <= Math.ceil(def.mag * 0.25);
  return (
    <div className="hudblock absolute right-6 bottom-6 flex flex-col items-end gap-2">
      {carrying && <p className="bg-strike px-3 py-1 font-cond text-lg font-bold text-ink">You carry the charge</p>}
      <div className="flex items-end gap-5 bg-ink/75 px-5 py-3">
        <ol className="grid justify-items-end gap-1.5">
          {slots.map((id, i) => (
            <li key={i} className={cx('flex h-5 items-center gap-2.5 transition-opacity', i !== slot && (id ? 'opacity-45' : 'opacity-30'))}>
              {id ? <WeaponArt id={id} className="h-4 w-20 object-right" /> : <span className="w-20 text-right text-xs">Empty</span>}
              <Hint a={(['slot1', 'slot2', 'slot3'] as const)[i]!} className="max-w-14 min-w-2" />
            </li>
          ))}
        </ol>
        <div className="w-36 text-right">
          <p className="truncate text-xs text-mute">{def.name}</p>
          {mag >= 0 ? (
            <p className="nums font-cond leading-none font-bold"><span className={cx('text-5xl', low && 'text-bad')} data-testid="mag">{mag}</span><span className="ml-1.5 text-2xl text-mute">/ {reserve}</span></p>
          ) : <p className="font-cond text-4xl leading-[1.15] font-bold">Melee</p>}
          <div className="mt-2 h-1.5 bg-bone/15"><div className={cx('h-full', reload > 0 ? 'bg-strike' : 'bg-bone')} style={{ width: `${mag < 0 ? 0 : reload > 0 ? reload * 100 : (mag / def.mag) * 100}%` }} /></div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Bottom centre: grenades, ability, power, breath ---------------- */

/** The key that uses a slot, sitting on its lower edge. */
function Cap({ a, faint }: { a: ActionId; faint?: boolean }) {
  const label = useKey(a);
  return (
    <kbd className={cx('absolute -bottom-2.5 left-1/2 max-w-[calc(100%+0.75rem)] min-w-5 -translate-x-1/2 truncate rounded-sm px-1 text-center font-cond text-sm leading-5 font-bold', label === '–' ? 'bg-bad text-ink' : faint ? 'bg-line text-bone' : 'bg-bone text-ink')}>
      {label === '–' ? 'no key' : label}
    </kbd>
  );
}

const Caption = ({ children, style, className }: { children: ReactNode; style?: CSSProperties; className?: string }) => <p className={cx('hudtext mb-1 text-center font-cond text-sm leading-tight font-semibold whitespace-nowrap', className)} style={style}>{children}</p>;

function Grenades() {
  const { nades, nade } = usePart('nades', 'nade');
  const left = nades.split(',').map(Number), stock = [0, 1, 2].map((i) => (nade + i) % 3).filter((i) => left[i]! > 0);
  // The one the next press throws, and the one the change key goes to.
  const now = stock[0], next = stock[1];
  return (
    <div data-testid="nades">
      <Caption className={now === undefined ? 'text-mute' : ''}>{now === undefined ? 'No grenades' : NADES[NADE_ORDER[now]!].name}</Caption>
      <div className="flex gap-1.5">
        {NADE_ORDER.map((id, i) => (
          <div key={id} className={cx('relative grid size-12 place-items-center bg-ink/75', i === now && 'outline-2 -outline-offset-2 outline-bone', !left[i] ? 'text-bone/30' : i === now ? 'text-bone' : 'text-bone/70')} data-testid={`nade-${id}`} data-selected={i === now || undefined}>
            <Icon id={id} label={`${NADES[id].name}: ${left[i]}`} className="size-6.5" />
            {left[i]! > 0 && <span className="nums absolute top-0.5 right-1 font-cond text-sm leading-none font-bold">{left[i]}</span>}
            {i === now && <Cap a="nade" />}{i === next && <Cap a="nadeNext" faint />}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Three kills fill it. While it waits to be used it glows in its own colour, and while it runs the square empties. */
function Ability() {
  const { ability, boost, charges, abilityLeft } = usePart('ability', 'boost', 'charges', 'abilityLeft');
  const def = ABILITIES[ability], running = abilityLeft > 0, ready = !running && (boost >= STREAK_KILLS || charges > 0);
  const look: CSSProperties = ready ? { background: def.color } : running ? { boxShadow: `inset 0 0 0 2px ${def.color}` } : {};
  return (
    <div className="grid justify-items-center" data-testid="ability" data-state={running ? 'running' : ready ? 'ready' : 'charging'}>
      <Caption className={ready || running ? '' : 'text-mute'} style={ready || running ? { color: def.color } : undefined}>
        {ready ? (charges > 0 ? `${def.name}, ${charges} left` : `${def.name} ready`) : def.name}
      </Caption>
      <div className={cx('relative grid size-16 place-items-center overflow-visible', ready ? 'animate-ready text-ink' : 'bg-ink/75')}
        style={{ ...look, '--glow': def.color } as CSSProperties}>
        {running && <span className="absolute inset-x-0 bottom-0 opacity-35 transition-[height] duration-300 ease-linear" style={{ height: `${Math.min(100, (abilityLeft / def.seconds) * 100)}%`, background: def.color }} />}
        <span className="absolute inset-x-1.5 top-1.5 flex gap-1" role="img" aria-label={`${Math.min(boost, STREAK_KILLS)} of ${STREAK_KILLS} kills`}>
          {Array.from({ length: STREAK_KILLS }, (_, i) => <span key={i} className="h-1.5 flex-1" style={{ background: i < boost ? (ready ? '#0c1013' : def.color) : ready ? 'rgb(12 16 19 / 0.25)' : 'rgb(235 232 220 / 0.25)' }} />)}
        </span>
        {running ? <span className="nums relative mt-1 font-cond text-3xl leading-none font-extrabold">{Math.ceil(abilityLeft)}</span>
          : <span className="relative mt-1.5" style={ready ? undefined : { color: def.color, opacity: boost > 0 ? 0.8 : 0.5 }}><Icon id={ability} className="block size-8" /></span>}
        {!running && <Cap a="ability" faint={!ready} />}
      </div>
    </div>
  );
}

function Power() {
  const { power, powerN } = usePart('power', 'powerN');
  if (!power || powerN <= 0) return null;
  const def = POWERS[power];
  return (
    <div key={power} className="grid animate-rise justify-items-center" data-testid="power">
      <Caption style={{ color: def.color }}>{def.name}</Caption>
      <div className="relative grid size-16 place-items-center bg-ink/75" style={{ color: def.color, boxShadow: `inset 0 0 0 2px ${def.color}` }}>
        <Icon id={power} className="size-8" />
        <span className="nums absolute top-1 right-1.5 font-cond text-base leading-none font-bold text-bone" aria-label={`${powerN} uses left`}>{powerN}</span>
        <Cap a="power" />
      </div>
    </div>
  );
}

/** Only while there is something to say: a rested player sees nothing. */
function Stamina() {
  const { stamina, winded } = usePart('stamina', 'winded');
  const on = stamina < 0.995;
  return (
    <div className={cx('mx-auto mb-2.5 flex h-4 w-60 items-center gap-2 transition-opacity duration-300', on ? 'opacity-100' : 'opacity-0')} data-testid="stamina" data-on={on || undefined} aria-hidden={!on}>
      <Icon id="sprint" className={cx('size-3.5', winded && 'text-bad')} />
      <div className="h-2 flex-1 bg-ink/75 p-0.5"><div className={cx('h-full', winded ? 'animate-alarm bg-bad' : stamina < 0.3 ? 'bg-atk' : 'bg-bone')} style={{ width: `${stamina * 100}%` }} /></div>
    </div>
  );
}

function Kit() {
  return (
    <div className="hudblock absolute bottom-6 left-1/2 -translate-x-1/2 pb-1">
      <Stamina />
      <div className="flex items-end justify-center gap-5"><Grenades /><Ability /><Power /></div>
    </div>
  );
}

/* ---------------- Around the crosshair ---------------- */

/** Whoever is under the crosshair. The dot carries the colour, so a dark one is still readable. */
function TargetName() {
  const target = useHud((s) => s.target);
  if (!target) return null;
  return (
    <p className="hudblock absolute top-[calc(50%+2.6rem)] left-1/2 flex -translate-x-1/2 items-center gap-2 bg-ink/60 px-2 py-0.5 whitespace-nowrap" data-testid="target">
      <span className="size-3 rounded-full border border-bone/70" style={{ background: target.color }} /><span className="font-semibold">{target.name}</span>
      {target.tag && <span className="text-sm text-mute">{target.tag}</span>}
    </p>
  );
}

/** Contextual line under the crosshair: plant, defuse, pick up, reload. */
function Prompt() {
  const { action, progress, actor, interact, mag, reserve, reload, notice } = usePart('action', 'progress', 'actor', 'interact', 'mag', 'reserve', 'reload', 'notice');
  const myIdx = useApp((s) => s.myIdx);
  const working = actor === myIdx && progress > 0, line = 'hudtext flex items-center text-lg whitespace-pre';
  return (
    <div className="hudblock absolute top-[62%] left-1/2 grid -translate-x-1/2 justify-items-center gap-2 text-center" data-testid="prompt">
      {working ? (
        <div className="w-64 bg-ink/80 px-4 py-3">
          <p className="mb-2 font-medium">{action === 'defuse' ? 'Defusing' : 'Planting'}. Keep holding <Key a="use" /></p>
          <div className="h-2 bg-bone/15"><div className="h-full bg-strike" style={{ width: `${progress * 100}%` }} /></div>
        </div>
      ) : action ? <p className={line}>Hold <Key a="use" /> to {action === 'plant' ? 'plant the charge' : 'defuse the charge'}</p>
        : interact ? <p className={line}><Icon id={interact.kind} className="mr-2 size-5 text-supply drop-shadow-[0_1px_1px_rgb(0_0_0/0.8)]" />Press <Key a="use" /> to {interact.label}</p>
          : mag === 0 && reload === 0 ? <p className={line}>{reserve > 0 ? <>Press <Key a="reload" /> to reload</> : 'Out of ammunition. Switch weapon'}</p> : null}
      {notice && <p className="hudtext animate-fade">{notice}</p>}
    </div>
  );
}

function BannerView() {
  const b = useHud((s) => s.banner);
  if (!b) return null;
  return (
    <div key={b.id} role="status" className="hudblock absolute top-[21%] left-1/2 w-max max-w-[90vw] -translate-x-1/2">
      <div className="animate-banner bg-ink/75 px-10 py-4 text-center">
        <p className={cx('font-cond text-5xl font-extrabold', TEAM_TEXT[b.tone])}>{b.title}</p>
        {b.sub && <p className="mt-1.5 text-lg">{b.sub}</p>}
      </div>
    </div>
  );
}

function Death() {
  const { death, respawn, spectating, phase } = usePart('death', 'respawn', 'spectating', 'phase');
  const mode = useApp((s) => s.room?.mode) ?? 'bomb', own = me()?.name;
  const cause = !death ? null
    : death.weapon === 'bomb' ? 'Killed by the explosion'
      : !death.by ? (death.weapon === 'fall' ? 'You fell' : 'You died')
        : death.by === own ? { frag: 'Killed by your own grenade', fire: 'Burned by your own fire', airstrike: 'Killed by your own airstrike' }[death.weapon as string] ?? 'You died' : null;
  return (
    <div className="hudblock absolute bottom-[14%] left-1/2 w-max max-w-[90vw] -translate-x-1/2 animate-rise bg-ink/80 px-8 py-5 text-center" data-testid="death">
      {death && (
        <div className="flex items-center justify-center gap-3 font-cond text-3xl font-bold">
          {cause ? <span>{cause}</span> : <><span>Killed by <span className={TEAM_TEXT[death.team]}>{death.by}</span></span><WeaponMark w={death.weapon} big />{death.head && <HeadIcon />}</>}
        </div>
      )}
      <p className={cx('text-mute', death && 'mt-2')}>
        {!isRoundMode(mode) || phase === Phase.Warmup || phase === Phase.Countdown ? (respawn > 0 ? `Back in ${respawn}` : 'Respawning')
          : spectating ? <>Watching {spectating}. <Key a="fire" /> for the next {isTeamMode(mode) ? 'teammate' : 'player'}</> : phase === Phase.RoundEnd ? 'Next round is about to start' : 'You are back next round'}
      </p>
    </div>
  );
}

const BLACK = 'bg-[radial-gradient(circle_at_center,transparent_0,transparent_calc(43vh-2px),#000_43vh)]';

/** The long rifle has a fine cross; the marksman rifle a wide, clear picture with a chevron and marks for distance. */
function Scope() {
  const id = useHud((s) => (s.slot === 0 ? s.primary : s.secondary));
  if (id === 'dmr') return (
    <div className={cx('absolute inset-0', BLACK)} data-testid="scope-dmr">
      <svg viewBox="-50 -50 100 100" className="absolute top-1/2 left-1/2 h-[86vh] w-[86vh] -translate-x-1/2 -translate-y-1/2">
        <circle r="49.2" fill="none" stroke="#000" strokeOpacity="0.55" strokeWidth="1.6" />
        <path d="M-49 0H-13M13 0H49M0 49V16" stroke="#000" strokeWidth="0.55" />
        <path d="M-49 0H-30M30 0H49M0 49V34" stroke="#000" strokeWidth="1.5" />
        <path d="M-3.4 6.2h6.8M-2.6 10h5.2M-1.8 13.4h3.6" stroke="#000" strokeWidth="0.5" />
        <path d="M-2.7 3.1 0 0l2.7 3.1" fill="none" stroke="#000" strokeWidth="1.5" strokeOpacity="0.55" /><path d="M-2.7 3.1 0 0l2.7 3.1" fill="none" stroke="#ff5b35" strokeWidth="0.8" />
      </svg>
    </div>
  );
  return (
    <div className={cx('absolute inset-0', BLACK)} data-testid="scope">
      <div className="absolute top-[7vh] left-1/2 h-[86vh] w-px bg-black" /><div className="absolute top-1/2 left-1/2 h-px w-[86vh] -translate-x-1/2 bg-black" />
      <div className="absolute top-1/2 left-1/2 h-[3px] w-[24vh] -translate-x-[43vh] -translate-y-px bg-black" /><div className="absolute top-1/2 left-1/2 h-[3px] w-[24vh] translate-x-[19vh] -translate-y-px bg-black" />
      <div className="absolute top-1/2 left-1/2 h-[24vh] w-[3px] -translate-x-px translate-y-[19vh] bg-black" />
      <div className="absolute top-1/2 left-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-strike" />
    </div>
  );
}

function Stats() {
  const { fps, ping } = usePart('fps', 'ping');
  return <p className="nums hudtext hudblock absolute top-[14.2rem] left-5 text-sm">{fps} fps, {ping} ms</p>;
}

export function Hud() {
  const { alive, scoped, result, bomb, scoreboard } = usePart('alive', 'scoped', 'result', 'bomb', 'scoreboard');
  const actor = useHud((s) => (s.actor !== 255 && s.progress > 0 ? s.actor : 255));
  const room = useApp((s) => s.room), myIdx = useApp((s) => s.myIdx);
  const stats = useSettings((s) => s.showStats);
  if (!room || result) return null;
  const mine = room.players.find((p) => p.idx === myIdx)?.team;
  return (
    <div className="pointer-events-none fixed inset-0 z-10 select-none" data-testid="hud">
      {scoped && <Scope />}
      <Veil />
      <Reticle />
      {/* The scoreboard takes the whole screen and says all of this itself. */}
      {!scoreboard && (
        <>
          <Radar />
          {stats && <Stats />}
          <TopBar />
          <Feed />
          <BannerView />
          {alive ? <><Vitals /><Kit /><Ammo /><TargetName /><Prompt /></> : <Death />}
          {actor !== 255 && actor !== myIdx && mine === 'defenders' && bomb === BombState.Planted && <p className="hudtext absolute bottom-[34%] left-1/2 -translate-x-1/2">{nameOf(actor)} is defusing</p>}
        </>
      )}
    </div>
  );
}
