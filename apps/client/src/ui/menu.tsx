import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  cleanCode, cleanName, DM, GAME_MODES, HOTSPOT, IMPOSTOR, loadMap, MAP_IDS, MAP_NAMES, MAX_PLAYERS, MIN_PLAYERS, Phase, ROUND_WIN_OPTIONS,
  type GameMode, type LeaderboardRow, type MapId, type RoomOptions, type RoomSummary,
} from '@strike/shared';
import { uiSound } from '../audio/engine.ts';
import { actions, ask, SERVER_URL } from '../net/connection.ts';
import { app, setApp, useApp, type Screen } from '../state/app.ts';
import { ACTION_NAME, bindLabel, type ActionId } from '../state/binds.ts';
import { useSettings } from '../state/settings.ts';
import { Icon } from './icons.tsx';
import { Button, Choice, cx, MODE_NAME, Slider, Toggle } from './kit.tsx';
import { MapPlan } from './mapArt.tsx';
import { openSettings } from './Settings.tsx';

const go = (screen: Screen, createPublic = false): void => setApp({ screen, createPublic });

/** One line per mode, for whoever has not played it. */
const MODE_ABOUT: Record<GameMode, string> = {
  bomb: 'Attackers plant the charge, defenders stop them. One life per round.',
  hotspot: 'Two teams fight over one zone. It scores for whoever holds it, and moves every minute.',
  impostor: 'Everybody looks innocent, but a few are out to kill the rest. Find out who.',
  deathmatch: 'Everyone for themselves. You come back seconds after dying.',
};

/** What ends a match with these settings. */
export const rulesOf = (o: RoomOptions): string =>
  o.mode === 'bomb' ? `First to ${o.roundsToWin} rounds` : o.mode === 'hotspot' ? `First to ${o.hotspotGoal} points` : o.mode === 'impostor' ? `${o.roundsToWin} rounds` : `${o.dmMinutes} minutes`;

/** Left-hand column over the live map, used by every pre-game screen. `foot` stays in view while the rest scrolls. */
function Column({ children, wide, foot }: { children: ReactNode; wide?: boolean; foot?: ReactNode }) {
  return (
    <main className={cx('fixed inset-y-0 left-0 flex w-full animate-rise flex-col border-r border-line bg-ink/88', wide ? 'max-w-3xl' : 'max-w-md')}>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-10 py-8">{children}</div>
      {foot && <div className="shrink-0 border-t border-line px-10 py-4">{foot}</div>}
    </main>
  );
}

function Header({ title }: { title: string }) {
  return (
    <header className="mb-6 flex items-center justify-between">
      <h1 className="text-5xl font-extrabold">{title}</h1>
      <Button look="quiet" onClick={() => go('menu')}>Back</Button>
    </header>
  );
}

function NameField() {
  const name = useApp((s) => s.name);
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const save = (): void => { const n = cleanName(draft, ''); if (n && n !== app().name) void actions.rename(n); else setDraft(app().name); };
  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); (document.activeElement as HTMLElement | null)?.blur(); }}>
      <label htmlFor="callsign" className="mb-1.5 block text-sm text-mute">Your name in the game</label>
      <input id="callsign" data-testid="name" value={draft} maxLength={16} autoComplete="nickname" spellCheck={false} placeholder="Type a name" onChange={(e) => setDraft(e.target.value)} onBlur={save}
        className="h-12 w-full rounded-sm border border-line bg-plate px-3 text-lg font-semibold placeholder:font-normal placeholder:text-mute hover:border-mute" />
    </form>
  );
}

/** Rows of the controls panel. Several actions share one when their keys belong together. */
const KEYS: [ActionId[], string][] = [
  [['forward', 'left', 'back', 'right'], 'Move'], [['sprint'], 'Sprint'], [['jump'], 'Jump'], [['crouch'], 'Crouch'], [['walk'], 'Walk quietly'],
  [['fire'], 'Fire'], [['ads'], 'Aim'], [['reload'], 'Reload'], [['nade'], 'Throw grenade'], [['nadeNext'], 'Change grenade'],
  [['slot1', 'slot2', 'slot3'], 'Weapons'], [['use'], 'Use, plant, defuse'], [['drop'], 'Drop weapon'], [['ability'], 'Streak ability'], [['power'], 'Crate power'],
  [['loadout'], 'Loadout'], [['scoreboard'], ACTION_NAME.scoreboard],
];

function ControlsPanel() {
  const binds = useSettings((s) => s.binds);
  return (
    <section className="border border-line bg-ink/80 p-5" data-testid="menu-controls">
      <header className="mb-3 flex items-center justify-between">
        <h2 className="text-xl">Controls</h2>
        <Button size="sm" data-testid="menu-change-controls" onClick={() => openSettings('controls')}>Change controls</Button>
      </header>
      <dl className="columns-2 gap-6 text-sm">
        {KEYS.map(([ids, what]) => (
          <div key={what} className="flex items-baseline justify-between gap-3 pb-1">
            <dt className="text-mute">{what}</dt><dd className="text-right font-cond font-bold">{ids.map((a) => bindLabel(binds, a)).join(' ')}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-3"><dt className="text-mute">Pause</dt><dd className="font-cond font-bold">Esc</dd></div>
      </dl>
    </section>
  );
}

function SidePanels() {
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  useEffect(() => {
    const ac = new AbortController();
    fetch(`${SERVER_URL}/api/leaderboard`, { signal: ac.signal }).then((r) => (r.ok ? r.json() : [])).then((r: LeaderboardRow[]) => setRows(r.slice(0, 5)), () => {});
    return () => ac.abort();
  }, []);
  return (
    <aside className="fixed right-8 bottom-8 hidden max-h-[calc(100vh-4rem)] w-104 animate-fade space-y-4 overflow-y-auto lg:block">
      {rows.length > 0 && (
        <section className="border border-line bg-ink/80 p-5">
          <h2 className="mb-3 text-xl">Top players</h2>
          <table className="nums w-full text-sm">
            <thead className="text-left text-mute"><tr><th className="pb-1 font-normal">Name</th><th className="pb-1 text-right font-normal">Kills</th><th className="pb-1 text-right font-normal">Wins</th></tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-line"><td className="max-w-40 truncate py-1.5 font-medium">{r.name}</td><td className="text-right">{r.kills}</td><td className="text-right">{r.wins}</td></tr>)}</tbody>
          </table>
        </section>
      )}
      <ControlsPanel />
    </aside>
  );
}

const COUNTS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];

export function MainMenu() {
  const { conn, busy, invite } = useApp();
  const ready = conn === 'online' && !busy;
  const [touchOnly] = useState(() => !matchMedia('(any-pointer: fine)').matches);
  return (
    <>
      <Column>
        <h1 className="font-extrabold tracking-tight uppercase">
          <span className="block text-[2.6rem]">Project</span>
          <span className="block text-[6.6rem] leading-[0.8] text-strike">Strike</span>
        </h1>
        <p className="mt-5 max-w-xs text-mute">{COUNTS[GAME_MODES.length]} ways to play, {COUNTS[MAP_IDS.length]!.toLowerCase()} maps, no bots. Two to ten players, right here in the browser.</p>
        {touchOnly && <p className="mt-4 border-l-2 border-strike pl-3 text-sm">This game needs a keyboard and a mouse. Open it on a computer to play.</p>}

        <div className="mt-auto pt-8"><NameField /></div>

        <nav className="mt-6 grid gap-2.5">
          {invite ? (
            <Button look="primary" size="lg" data-testid="join-invite" disabled={!ready} onClick={() => void actions.join(invite)}>Join room {invite}</Button>
          ) : (
            <Button look="primary" size="lg" data-testid="play" disabled={!ready} onClick={() => void actions.quick()}>{conn === 'online' ? 'Play now' : 'Connecting to the server…'}</Button>
          )}
          <div className="grid grid-cols-2 gap-2.5">
            {invite && <Button className="col-span-2" disabled={!ready} onClick={() => void actions.quick()}>Play a public match instead</Button>}
            <Button data-testid="create" disabled={!ready} onClick={() => go('create')}>Create a room</Button>
            <Button data-testid="join" disabled={!ready} onClick={() => go('join')}>Join with a code</Button>
            <Button data-testid="browse" disabled={!ready} onClick={() => go('browser')}>Browse rooms</Button>
            <Button data-testid="settings" onClick={() => openSettings()}>Settings</Button>
          </div>
        </nav>
      </Column>
      <SidePanels />
    </>
  );
}

const PHASE_LABEL: Record<number, string> = {
  [Phase.Warmup]: 'Waiting for players', [Phase.Countdown]: 'Starting', [Phase.Freeze]: 'In play', [Phase.Live]: 'In play', [Phase.Planted]: 'In play', [Phase.RoundEnd]: 'In play', [Phase.MatchEnd]: 'Match ending',
};

export function RoomBrowser() {
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [error, setError] = useState('');
  const busy = useApp((s) => s.busy);
  const load = useCallback(() => ask<RoomSummary[]>('room:list').then((r) => { setRooms(r); setError(''); }, (e: Error) => setError(e.message)), []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 4000); return () => clearInterval(t); }, [load]);
  return (
    <Column wide>
      <Header title="Public rooms" />
      {error && <p className="mb-4 text-bad" role="alert">{error}</p>}
      {!rooms ? !error && <p className="text-mute">Looking for rooms…</p> : rooms.length === 0 ? (
        <div className="border border-line bg-plate p-6">
          <p className="mb-4">No public rooms are open right now. Create one and others will see it here.</p>
          <Button look="primary" onClick={() => go('create', true)}>Create a room</Button>
        </div>
      ) : (
        <ul className="border-y border-line" data-testid="rooms">
          {rooms.map((r) => {
            const full = r.players >= r.maxPlayers;
            return (
              <li key={r.code} className="grid grid-cols-[1fr_auto_auto] items-center gap-6 border-t border-line py-3 first:border-t-0">
                <div className="min-w-0">
                  <p className="truncate text-lg font-semibold">{r.name}</p>
                  <p className="text-sm text-mute">{MODE_NAME[r.mode]} on {MAP_NAMES[r.map]}. {PHASE_LABEL[r.phase]}.</p>
                </div>
                <p className="nums font-cond text-2xl font-bold" aria-label={`${r.players} of ${r.maxPlayers} players`}>{r.players}<span className="text-mute">/{r.maxPlayers}</span></p>
                <Button disabled={full || busy} onClick={() => void actions.join(r.code)}>{full ? 'Full' : 'Join'}</Button>
              </li>
            );
          })}
        </ul>
      )}
    </Column>
  );
}

export function JoinRoom() {
  const [code, setCode] = useState('');
  const { busy, conn } = useApp();
  const ok = code.length === 5;
  const submit = (e: FormEvent): void => { e.preventDefault(); if (ok) void actions.join(code); };
  return (
    <Column>
      <Header title="Join a room" />
      <form onSubmit={submit}>
        <label htmlFor="code" className="mb-2 block text-mute">Enter the five-character code your friend sent you.</label>
        <input id="code" data-testid="code" autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} value={code} onChange={(e) => setCode(cleanCode(e.target.value).slice(0, 5))}
          className="h-20 w-full rounded-sm border border-line bg-plate pl-[0.35em] text-center font-cond text-5xl font-bold tracking-[0.35em] uppercase hover:border-mute" />
        <Button look="primary" size="lg" type="submit" className="mt-4 w-full" data-testid="join-submit" disabled={!ok || busy || conn !== 'online'}>Join</Button>
      </form>
    </Column>
  );
}

/** A choice big enough to explain itself. */
function Card({ name, chosen, onPick, testId, className, children }: { name: string; chosen: boolean; onPick: () => void; testId: string; className?: string; children: ReactNode }) {
  return (
    <label data-testid={testId} className={cx('relative min-w-0 border-2 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-strike', chosen ? 'border-strike bg-raise' : 'border-line bg-plate hover:border-mute', className)}>
      <input type="radio" name={name} className="absolute inset-0 cursor-pointer opacity-0" checked={chosen} onChange={() => { uiSound.click(); onPick(); }} />
      {children}
      {chosen && <span className="absolute -top-0.5 -right-0.5 grid size-4 place-items-center bg-strike text-ink"><Icon id="check" className="size-2.5" /></span>}
    </label>
  );
}

/** Match settings, shared by room creation and the host's controls in the lobby. */
export function OptionsForm({ value, onChange }: { value: RoomOptions; onChange: (p: Partial<RoomOptions>) => void }) {
  const { mode } = value, least = mode === 'impostor' ? IMPOSTOR.minPlayers : MIN_PLAYERS;
  const numbers = (list: readonly number[], unit = '') => list.map((v) => ({ value: v, label: `${v}${unit}` }));
  return (
    <div className="grid gap-4">
      <fieldset>
        <legend className="mb-1.5 text-sm text-mute">Mode</legend>
        <div className="grid grid-cols-2 gap-2.5">
          {GAME_MODES.map((m) => (
            <Card key={m} name="mode" testId={`mode-${m}`} chosen={mode === m} className="px-3 py-2" onPick={() => onChange({ mode: m, ...(m === 'impostor' ? { maxPlayers: Math.max(IMPOSTOR.minPlayers, value.maxPlayers) } : {}) })}>
              <span className="block font-cond text-xl leading-tight font-bold">{MODE_NAME[m]}</span><span className="block text-sm leading-snug text-mute">{MODE_ABOUT[m]}</span>
            </Card>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-sm text-mute">Map</legend>
        <div className="grid grid-cols-3 gap-2.5">
          {MAP_IDS.map((id: MapId) => (
            <Card key={id} name="map" testId={`map-${id}`} chosen={value.map === id} onPick={() => onChange({ map: id })}>
              <MapPlan id={id} mode={mode} className="h-28 w-full bg-ink object-contain p-1.5" />
              <span className="block px-3 py-2"><span className="block font-cond text-xl leading-tight font-bold">{MAP_NAMES[id]}</span><span className="block text-sm leading-snug text-mute">{loadMap(id).def.tagline}</span></span>
            </Card>
          ))}
        </div>
      </fieldset>
      {mode === 'bomb' && <Choice label="Rounds to win" value={value.roundsToWin} onChange={(roundsToWin) => onChange({ roundsToWin })} options={numbers(ROUND_WIN_OPTIONS)} />}
      {mode === 'impostor' && <Choice label="Rounds to play" value={value.roundsToWin} onChange={(roundsToWin) => onChange({ roundsToWin })} options={numbers(ROUND_WIN_OPTIONS)} />}
      {mode === 'hotspot' && <Choice label="Points to win" value={value.hotspotGoal} onChange={(hotspotGoal) => onChange({ hotspotGoal })} options={numbers(HOTSPOT.goalOptions)} />}
      {mode === 'deathmatch' && <Choice label="Match length" value={value.dmMinutes} onChange={(dmMinutes) => onChange({ dmMinutes })} options={numbers(DM.minuteOptions, ' min')} />}
      <div>
        <Slider label="Player limit" value={Math.max(least, value.maxPlayers)} min={least} max={MAX_PLAYERS} step={1} format={String} onChange={(maxPlayers) => onChange({ maxPlayers })} />
        {mode === 'impostor' && <p className="mt-1 text-sm text-mute" data-testid="impostor-needs">This mode needs at least {IMPOSTOR.minPlayers} players. From {IMPOSTOR.detectiveFrom} on, one of them is a detective.</p>}
      </div>
      <Toggle label="Private: only people with the code can join" value={value.isPrivate} onChange={(isPrivate) => onChange({ isPrivate })} />
    </div>
  );
}

export function CreateRoom() {
  const { name, busy, conn } = useApp();
  const [o, setO] = useState<RoomOptions>({ name: '', isPrivate: !app().createPublic, map: 'industrial', mode: 'bomb', maxPlayers: 10, roundsToWin: 5, dmMinutes: 5, hotspotGoal: HOTSPOT.goalOptions[1] });
  const fallback = `${name || 'Guest'}'s room`;
  return (
    <Column wide foot={<Button look="primary" size="lg" type="submit" form="create-room" className="w-full" data-testid="create-submit" disabled={busy || conn !== 'online'}>Create room</Button>}>
      <Header title="Create a room" />
      <form id="create-room" className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void actions.create({ ...o, name: o.name.trim() || fallback }); }}>
        <div>
          <label htmlFor="roomname" className="mb-1.5 block text-sm text-mute">Room name</label>
          <input id="roomname" value={o.name} maxLength={28} placeholder={fallback} onChange={(e) => setO({ ...o, name: e.target.value })} className="h-11 w-full rounded-sm border border-line bg-plate px-3 placeholder:text-mute hover:border-mute" />
        </div>
        <OptionsForm value={o} onChange={(p) => setO({ ...o, ...p })} />
      </form>
    </Column>
  );
}
