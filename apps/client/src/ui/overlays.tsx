import { useEffect, type ReactNode } from 'react';
import { isRoundMode, isTeamMode, MAP_NAMES, STREAK_KILLS, type GameMode, type RoomState, type RosterEntry } from '@strike/shared';
import { input } from '../game/input.ts';
import { ROLE_NAME } from '../game/words.ts';
import { actions } from '../net/connection.ts';
import { app, setApp, useApp } from '../state/app.ts';
import { bindLabel, type ActionId } from '../state/binds.ts';
import { useHud } from '../state/hud.ts';
import { settings } from '../state/settings.ts';
import { Icon } from './icons.tsx';
import { Button, clock, cx, Dialog, MODE_NAME, ROLE_TEXT, TEAM_NAME, TEAM_TEXT } from './kit.tsx';
import { LoadoutPicker } from './Loadout.tsx';
import { copy, MatchSettings, Swatch } from './Lobby.tsx';
import { openSettings, SettingsDialog } from './Settings.tsx';
import { outcome, ranked } from './standings.ts';

const resume = (): void => { setApp({ overlay: 'none' }); void input.capture(); };

/* ---------------- Standings ---------------- */

type Column = [title: string, cell: (p: RosterEntry) => ReactNode];
const kills: Column = ['Kills', (p) => p.kills], deaths: Column = ['Deaths', (p) => p.deaths], assists: Column = ['Assists', (p) => p.assists], damage: Column = ['Damage', (p) => p.damage];
const ping: Column = ['Ping', (p) => p.ping], heads: Column = ['Headshots', (p) => (p.kills ? `${Math.round((p.headshots / p.kills) * 100)}%` : '–')];
const role: Column = ['Role', (p) => (p.role ? <span className={cx('flex items-center gap-1.5', ROLE_TEXT[p.role])}><Icon id={p.role} className="size-4" />{ROLE_NAME[p.role]}</span> : <span className="text-mute">–</span>)];
/** The first column decides the order, or is what everybody asks about. */
const COLUMNS: Record<GameMode, Column[]> = {
  bomb: [kills, deaths, assists, damage, heads, ping],
  deathmatch: [kills, deaths, assists, damage, heads, ping],
  hotspot: [['Zone time', (p) => clock(p.score)], kills, deaths, assists, damage, ping],
  impostor: [['Points', (p) => p.score], role, kills, deaths, ping],
};

function Table({ players, mode, myIdx }: { players: RosterEntry[]; mode: GameMode; myIdx: number }) {
  const columns = COLUMNS[mode], secret = mode === 'impostor';
  return (
    <table className="nums w-full">
      <thead className="text-right text-sm text-mute">
        <tr><th className="w-full px-4 py-1.5 text-left font-normal">Player</th>{columns.map(([h]) => <th key={h} className={cx('px-3 py-1.5 font-normal whitespace-nowrap', h === 'Role' && 'text-left')}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {ranked(mode, players).map((p) => (
          <tr key={p.idx} className={cx('border-t border-line text-right', p.idx === myIdx && 'bg-bone/10', (!p.alive || !p.connected) && 'text-mute')}>
            <td className="max-w-0 px-4 py-1 text-left font-medium">
              <span className="flex items-center gap-2.5">
                {secret && <Swatch idx={p.idx} />}
                <span className="truncate">{p.name}</span>
                {!p.connected ? <span className="shrink-0 text-sm text-mute">reconnecting</span> : !p.deployed ? <span className="shrink-0 text-sm text-mute">in the lobby</span> : secret && !p.alive && <span className="shrink-0 text-sm text-mute">dead</span>}
              </span>
            </td>
            {columns.map(([h, cell], i) => <td key={h} className={cx('px-3 whitespace-nowrap', i === 0 && 'font-bold', h === 'Role' && 'min-w-28 text-left')}>{cell(p)}</td>)}
          </tr>
        ))}
        {!players.length && <tr className="border-t border-line"><td colSpan={columns.length + 1} className="px-4 py-2 text-mute">No one yet</td></tr>}
      </tbody>
    </table>
  );
}

function Tables() {
  const { room, myIdx } = useApp();
  if (!room) return null;
  if (!isTeamMode(room.mode)) return <div className="border border-line bg-ink/90"><Table players={room.players} mode={room.mode} myIdx={myIdx} /></div>;
  return (
    <div className="grid gap-3">
      {(['attackers', 'defenders'] as const).map((t) => (
        <section key={t} className="border border-line bg-ink/90">
          <h3 className={cx('flex items-center justify-between px-4 pt-2 text-2xl', TEAM_TEXT[t])}>{TEAM_NAME[t]}<span className="nums text-4xl">{t === 'attackers' ? room.scoreAttackers : room.scoreDefenders}</span></h3>
          <Table players={room.players.filter((p) => p.team === t)} mode={room.mode} myIdx={myIdx} />
        </section>
      ))}
    </div>
  );
}

const standing = (r: RoomState): string => {
  const round = Math.max(1, r.round);
  return r.mode === 'bomb' ? `Round ${round}, first to ${r.goal}` : r.mode === 'impostor' ? `Impostor, round ${round} of ${r.goal}` : r.mode === 'hotspot' ? `Hotspot, first to ${r.goal} points` : MODE_NAME[r.mode];
};

function Scoreboard() {
  const room = useApp((s) => s.room)!, seconds = useHud((s) => s.seconds);
  return (
    <div className="pointer-events-none fixed inset-0 z-20 grid animate-fade place-items-center bg-ink/60 p-6" data-testid="scoreboard">
      <div className="w-full max-w-4xl">
        <p className="hudtext mb-3 flex items-end justify-between text-lg">{standing(room)} on {MAP_NAMES[room.map]}<span className="nums font-cond text-4xl leading-none font-bold">{clock(seconds)}</span></p>
        <Tables />
      </div>
    </div>
  );
}

function Results() {
  const { room, myIdx, busy } = useApp();
  const result = useHud((s) => s.result), seconds = useHud((s) => s.seconds);
  if (!room || !result) return null;
  const { title, line, won } = outcome(room, result, myIdx);
  return (
    <main className="fixed inset-0 z-20 grid animate-fade place-items-center overflow-y-auto bg-ink/70 p-6" data-testid="results">
      <div className="w-full max-w-4xl animate-rise">
        <h1 className={cx('hudtext text-7xl font-extrabold', won ? 'text-strike' : 'text-bone')}>{title}</h1>
        <p className="hudtext mt-2 mb-4 text-lg">{line}</p>
        <Tables />
        <div className="mt-4 flex items-center justify-between gap-4">
          <p className="hudtext">{seconds > 0 ? `Next match in ${seconds}` : 'Next match is starting'}</p>
          <Button look="danger" className="bg-ink/80" disabled={busy} onClick={() => void actions.leave()}>Leave room</Button>
        </div>
      </div>
    </main>
  );
}

/* ---------------- Menus over the match ---------------- */

function Pause() {
  const { room, myIdx, busy } = useApp();
  return (
    <Dialog title="Paused" onClose={resume}>
      <div className="grid gap-2.5">
        <Button look="primary" size="lg" data-testid="resume" onClick={resume}>Back to the match</Button>
        <Button data-testid="pause-loadout" onClick={() => setApp({ overlay: 'loadout' })}>Change weapons and ability</Button>
        {room && isTeamMode(room.mode) && <Button data-testid="pause-team" onClick={() => setApp({ overlay: 'team' })}>Change team</Button>}
        {room?.hostIdx === myIdx && <Button data-testid="pause-match" onClick={() => setApp({ overlay: 'match' })}>Match settings</Button>}
        <div className="grid grid-cols-2 gap-2.5">
          <Button data-testid="pause-controls" onClick={() => openSettings('controls')}>Controls</Button>
          <Button data-testid="pause-settings" onClick={() => openSettings()}>Settings</Button>
        </div>
        <Button onClick={() => void copy(location.href, 'Invite link copied')}>Copy invite link</Button>
        <Button look="danger" data-testid="pause-leave" disabled={busy} onClick={() => void actions.leave()}>Leave the match</Button>
      </div>
      <p className="mt-4 text-sm text-mute">The match keeps running while this menu is open.</p>
    </Dialog>
  );
}

/** Opened with a key in the middle of a match, so the same key puts it away. */
function LoadoutMenu() {
  const mode = useApp((s) => s.room?.mode);
  useEffect(() => {
    const key = (e: KeyboardEvent): void => { if (!e.repeat && settings().binds.loadout.includes(e.code)) { e.preventDefault(); resume(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  return (
    <Dialog title="Loadout" onClose={resume} size="lg" foot={
      <>
        <p className="text-sm text-mute">Changes arrive the next time you spawn, or straight away {mode && isRoundMode(mode) ? 'before the round begins' : 'if you have only just appeared'}.</p>
        <Button look="primary" className="min-w-40" data-testid="loadout-done" onClick={resume}>Done</Button>
      </>
    }><LoadoutPicker /></Dialog>
  );
}

function TeamPicker() {
  const { room, myIdx } = useApp();
  const mine = room?.players.find((p) => p.idx === myIdx)?.team;
  return (
    <Dialog title="Change team" onClose={resume}>
      <div className="grid gap-2.5">
        {(['attackers', 'defenders'] as const).map((t) => (
          <Button key={t} size="lg" disabled={mine === t} className={cx('justify-between', TEAM_TEXT[t])} onClick={() => { void actions.team(t).then(resume); }}>
            {TEAM_NAME[t]}<span className="nums text-mute">{room?.players.filter((p) => p.team === t).length}</span>
          </Button>
        ))}
      </div>
      <p className="mt-4 text-sm text-mute">{room?.mode === 'hotspot' ? 'You come back with your new team after a few seconds.' : 'Switching during a round takes you out until the next one.'}</p>
    </Dialog>
  );
}

function ClickToPlay() {
  return (
    <button type="button" autoFocus className="fixed inset-0 z-20 grid animate-fade cursor-pointer place-items-center bg-ink/35" data-testid="click-to-play" onClick={() => void input.capture()}>
      <span className="bg-ink/85 px-8 py-5 font-cond text-3xl font-bold">Click to take control</span>
    </button>
  );
}

const TIPS: ((key: (a: ActionId) => string) => string)[] = [
  () => 'Stop before you shoot. Every weapon is far more accurate standing still.',
  (key) => `Hold ${key('walk')} to walk. Nobody can hear you.`,
  () => 'Aim at head height while you move. A rifle headshot takes one round.',
  () => 'Defusing takes six seconds. Clear the site first.',
  () => 'The knife lets you run faster than any rifle.',
  () => 'Firing shows you on the enemy radar, unless your weapon is suppressed.',
  (key) => `${key('sprint')} sprints. You cannot fire while you do, so slow down before a corner.`,
  (key) => `${key('drop')} drops the gun in your hands. Any player can pick it up.`,
  (key) => `Supply crates come down by parachute. Whoever opens one gets a power, used with ${key('power')}.`,
  (key) => `${STREAK_KILLS} kills charge your streak ability. ${key('ability')} sets it off.`,
  (key) => `${key('nadeNext')} changes the grenade that ${key('nade')} throws.`,
];

function Loading() {
  const { world, room } = useApp();
  const tip = TIPS[[...(room?.code ?? '')].reduce((n, c) => n + c.charCodeAt(0), 0) % TIPS.length]!;
  return (
    <div className="fixed inset-0 z-30 flex flex-col justify-end bg-ink p-12" role="status" data-testid="loading">
      <h1 className="text-7xl font-extrabold">{room ? MAP_NAMES[room.map] : 'Project Strike'}</h1>
      <p className="mt-4 max-w-lg text-lg text-mute">{tip((a) => bindLabel(settings().binds, a))}</p>
      <div className="mt-10 h-1.5 bg-line"><div className="h-full bg-strike transition-[width] duration-200" style={{ width: `${world.progress * 100}%` }} /></div>
      <p className="mt-2 text-sm text-mute">{world.label || 'Starting'}</p>
    </div>
  );
}

export function Overlays() {
  const { screen, overlay, conn, toast: t, locked, room, world, settingsOpen } = useApp();
  const scoreboard = useHud((s) => s.scoreboard), result = useHud((s) => s.result);
  const playing = screen === 'playing' && room !== null, loading = playing && world.map !== room.map;
  // The results screen needs the mouse back.
  useEffect(() => { if (result && document.pointerLockElement) document.exitPointerLock(); if (result && app().overlay === 'pause') setApp({ overlay: 'none' }); }, [result]);
  return (
    <>
      {playing && !result && !loading && (
        <>
          {scoreboard && overlay === 'none' && <Scoreboard />}
          {overlay === 'none' && !locked && <ClickToPlay />}
          {overlay === 'pause' && <Pause />}
          {overlay === 'team' && <TeamPicker />}
          {overlay === 'loadout' && <LoadoutMenu />}
          {overlay === 'match' && <MatchSettings onClose={() => setApp({ overlay: 'pause' })} />}
          {overlay === 'settings' && <SettingsDialog onClose={() => setApp({ overlay: 'pause' })} />}
        </>
      )}
      {playing && result && <Results />}
      {loading && <Loading />}
      {settingsOpen && <SettingsDialog onClose={() => setApp({ settingsOpen: false })} />}
      {conn === 'lost' && room && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-ink/75" role="alert">
          <div className="border border-line bg-plate p-8 text-center"><h2 className="text-3xl">Connection lost</h2><p className="mt-2 text-mute">Reconnecting. Your place in the match is held for 90 seconds.</p></div>
        </div>
      )}
      {conn === 'outdated' && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-ink/85" role="alert">
          <div className="max-w-sm border border-line bg-plate p-8 text-center"><h2 className="text-3xl">The game was updated</h2><p className="mt-2 mb-5 text-mute">Reload the page to get the version the server is running.</p><Button look="primary" onClick={() => location.reload()}>Reload</Button></div>
        </div>
      )}
      <div className="pointer-events-none fixed inset-x-0 bottom-8 z-50 grid place-items-center" aria-live="polite">
        {t && <p key={t.id} className={cx('animate-rise border bg-plate px-5 py-3 shadow-xl shadow-black/50', t.bad ? 'border-bad text-bad' : 'border-line')}>{t.text}</p>}
      </div>
    </>
  );
}
