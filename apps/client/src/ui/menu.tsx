import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  cleanCode, cleanName, DM, loadMap, MAP_IDS, MAP_NAMES, MAX_PLAYERS, MIN_PLAYERS, Phase, ROUND_WIN_OPTIONS, type GameMode, type LeaderboardRow, type MapId, type RoomOptions, type RoomSummary,
} from '@strike/shared';
import { actions, ask, SERVER_URL } from '../net/connection.ts';
import { app, setApp, useApp, type Screen } from '../state/app.ts';
import { Button, Choice, cx, Slider, Toggle } from './kit.tsx';
import { MapPlan } from './mapArt.tsx';

const go = (screen: Screen, createPublic = false): void => setApp({ screen, createPublic });
export const MODE_NAME: Record<GameMode, string> = { bomb: 'Classic Bomb', deathmatch: 'Deathmatch' };

/** Left-hand column over the live map, used by every pre-game screen. */
function Column({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <main className={cx('fixed inset-y-0 left-0 flex w-full animate-rise flex-col overflow-y-auto border-r border-line bg-ink/88 px-10 py-9', wide ? 'max-w-3xl' : 'max-w-md')}>
      {children}
    </main>
  );
}

function Header({ title }: { title: string }) {
  return (
    <header className="mb-7 flex items-center justify-between">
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

const KEYS: [string, string][] = [
  ['W A S D', 'Move'], ['Mouse', 'Aim'], ['Left click', 'Fire'], ['Right click', 'Aim down sights'], ['Space', 'Jump'], ['Shift', 'Walk quietly'],
  ['C', 'Crouch'], ['R', 'Reload'], ['1 2 3', 'Switch weapon'], ['E', 'Plant or defuse'], ['G', 'Drop the charge'], ['B', 'Loadout'], ['Tab', 'Scoreboard'], ['Esc', 'Pause'],
];

function SidePanels() {
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  useEffect(() => {
    const ac = new AbortController();
    fetch(`${SERVER_URL}/api/leaderboard`, { signal: ac.signal }).then((r) => (r.ok ? r.json() : [])).then((r: LeaderboardRow[]) => setRows(r.slice(0, 5)), () => {});
    return () => ac.abort();
  }, []);
  return (
    <aside className="fixed right-8 bottom-8 hidden max-h-[calc(100vh-4rem)] w-80 animate-fade space-y-4 overflow-y-auto lg:block">
      {rows.length > 0 && (
        <section className="border border-line bg-ink/80 p-5">
          <h2 className="mb-3 text-xl">Top players</h2>
          <table className="nums w-full text-sm">
            <thead className="text-left text-mute"><tr><th className="pb-1 font-normal">Name</th><th className="pb-1 text-right font-normal">Kills</th><th className="pb-1 text-right font-normal">Wins</th></tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-line"><td className="max-w-40 truncate py-1.5 font-medium">{r.name}</td><td className="text-right">{r.kills}</td><td className="text-right">{r.wins}</td></tr>)}</tbody>
          </table>
        </section>
      )}
      <section className="border border-line bg-ink/80 p-5">
        <h2 className="mb-3 text-xl">Controls</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1 text-sm">
          {KEYS.map(([k, d]) => <div key={k} className="contents"><dt className="font-cond font-bold text-bone">{k}</dt><dd className="text-mute">{d}</dd></div>)}
        </dl>
      </section>
    </aside>
  );
}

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
        <p className="mt-5 max-w-xs text-mute">Two teams, one charge, no bots. Two to ten players, right here in the browser.</p>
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
            <Button data-testid="settings" onClick={() => setApp({ settingsOpen: true })}>Settings</Button>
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

/** Match settings, shared by room creation and the host's controls in the lobby. */
export function OptionsForm({ value, onChange }: { value: RoomOptions; onChange: (p: Partial<RoomOptions>) => void }) {
  return (
    <div className="grid gap-5">
      <Choice<GameMode> label="Mode" value={value.mode} onChange={(mode) => onChange({ mode })} options={[{ value: 'bomb', label: MODE_NAME.bomb }, { value: 'deathmatch', label: MODE_NAME.deathmatch }]} />
      <fieldset>
        <legend className="mb-1.5 text-sm text-mute">Map</legend>
        <div className="grid grid-cols-2 gap-3">
          {MAP_IDS.map((id: MapId) => (
            <label key={id} className={cx('relative border-2 bg-plate transition-colors has-focus-visible:outline-2 has-focus-visible:outline-strike', value.map === id ? 'border-strike' : 'border-line hover:border-mute')}>
              <input type="radio" name="map" className="absolute inset-0 cursor-pointer opacity-0" checked={value.map === id} onChange={() => onChange({ map: id })} />
              <MapPlan id={id} className="h-36 w-full bg-ink object-contain p-2" />
              <span className="block p-3"><span className="block font-cond text-xl font-bold">{MAP_NAMES[id]}</span><span className="text-sm text-mute">{loadMap(id).def.tagline}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      {value.mode === 'bomb'
        ? <Choice label="Rounds to win" value={value.roundsToWin} onChange={(roundsToWin) => onChange({ roundsToWin })} options={ROUND_WIN_OPTIONS.map((v) => ({ value: v, label: String(v) }))} />
        : <Choice label="Match length" value={value.dmMinutes} onChange={(dmMinutes) => onChange({ dmMinutes })} options={DM.minuteOptions.map((v) => ({ value: v, label: `${v} min` }))} />}
      <Slider label="Player limit" value={value.maxPlayers} min={MIN_PLAYERS} max={MAX_PLAYERS} step={1} format={String} onChange={(maxPlayers) => onChange({ maxPlayers })} />
      <Toggle label="Private: only people with the code can join" value={value.isPrivate} onChange={(isPrivate) => onChange({ isPrivate })} />
    </div>
  );
}

export function CreateRoom() {
  const { name, busy, conn } = useApp();
  const [o, setO] = useState<RoomOptions>({ name: '', isPrivate: !app().createPublic, map: 'industrial', mode: 'bomb', maxPlayers: 10, roundsToWin: 5, dmMinutes: 5 });
  const fallback = `${name || 'Guest'}'s room`;
  return (
    <Column wide>
      <Header title="Create a room" />
      <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); void actions.create({ ...o, name: o.name.trim() || fallback }); }}>
        <div>
          <label htmlFor="roomname" className="mb-1.5 block text-sm text-mute">Room name</label>
          <input id="roomname" value={o.name} maxLength={28} placeholder={fallback} onChange={(e) => setO({ ...o, name: e.target.value })} className="h-11 w-full rounded-sm border border-line bg-plate px-3 placeholder:text-mute hover:border-mute" />
        </div>
        <OptionsForm value={o} onChange={(p) => setO({ ...o, ...p })} />
        <Button look="primary" size="lg" type="submit" data-testid="create-submit" disabled={busy || conn !== 'online'}>Create room</Button>
      </form>
    </Column>
  );
}
