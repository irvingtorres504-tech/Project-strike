import { useEffect } from 'react';
import { MAP_NAMES, type RosterEntry, type Team } from '@strike/shared';
import { input } from '../game/input.ts';
import { actions } from '../net/connection.ts';
import { app, setApp, useApp } from '../state/app.ts';
import { useHud } from '../state/hud.ts';
import { Button, cx, Dialog, TEAM_NAME, TEAM_TEXT } from './kit.tsx';
import { copy, LoadoutPicker, MatchSettings } from './Lobby.tsx';
import { MODE_NAME } from './menu.tsx';
import { SettingsDialog } from './Settings.tsx';

const resume = (): void => { setApp({ overlay: 'none' }); void input.capture(); };

function Table({ players, myIdx }: { players: RosterEntry[]; myIdx: number }) {
  const rows = [...players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  return (
    <table className="nums w-full">
      <thead className="text-right text-sm text-mute">
        <tr><th className="w-full px-4 py-1.5 text-left font-normal">Player</th>{['Kills', 'Deaths', 'Assists', 'Damage', 'Headshots', 'Ping'].map((h) => <th key={h} className="px-3 py-1.5 font-normal">{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.idx} className={cx('border-t border-line text-right', p.idx === myIdx && 'bg-bone/10', (!p.alive || !p.connected) && 'text-mute')}>
            <td className="max-w-0 truncate px-4 py-2 text-left font-medium">{p.name}{!p.connected ? ' (reconnecting)' : !p.deployed ? ' (in the lobby)' : ''}</td>
            <td className="px-3 font-bold">{p.kills}</td><td className="px-3">{p.deaths}</td><td className="px-3">{p.assists}</td><td className="px-3">{p.damage}</td>
            <td className="px-3">{p.kills ? `${Math.round((p.headshots / p.kills) * 100)}%` : '–'}</td><td className="px-3">{p.ping}</td>
          </tr>
        ))}
        {!rows.length && <tr className="border-t border-line"><td colSpan={7} className="px-4 py-2 text-mute">No one yet</td></tr>}
      </tbody>
    </table>
  );
}

function Tables() {
  const { room, myIdx } = useApp();
  if (!room) return null;
  if (room.mode === 'deathmatch') return <div className="border border-line bg-ink/90"><Table players={room.players} myIdx={myIdx} /></div>;
  return (
    <div className="grid gap-3">
      {(['attackers', 'defenders'] as const).map((t) => (
        <section key={t} className="border border-line bg-ink/90">
          <h3 className={cx('flex items-center justify-between px-4 pt-3 text-2xl', TEAM_TEXT[t])}>{TEAM_NAME[t]}<span className="nums text-4xl">{t === 'attackers' ? room.scoreAttackers : room.scoreDefenders}</span></h3>
          <Table players={room.players.filter((p) => p.team === t)} myIdx={myIdx} />
        </section>
      ))}
    </div>
  );
}

function Scoreboard() {
  const room = useApp((s) => s.room)!;
  return (
    <div className="pointer-events-none fixed inset-0 z-20 grid animate-fade place-items-center bg-ink/45 p-6" data-testid="scoreboard">
      <div className="w-full max-w-4xl">
        <p className="hudtext mb-3 text-lg">{room.mode === 'bomb' ? `Round ${Math.max(1, room.round)}, first to ${room.goal}` : MODE_NAME.deathmatch} on {MAP_NAMES[room.map]}</p>
        <Tables />
      </div>
    </div>
  );
}

function Results() {
  const { room, myIdx, busy } = useApp();
  const { result, seconds } = useHud();
  if (!room || !result) return null;
  const mine = room.players.find((p) => p.idx === myIdx), ffa = room.mode === 'deathmatch';
  const won = ffa ? result.winnerIdx === myIdx : mine?.team === result.winner;
  const best = [...room.players].sort((a, b) => b.kills * 2 + b.assists - (a.kills * 2 + a.assists))[0];
  const champion = room.players.find((p) => p.idx === result.winnerIdx)?.name;
  return (
    <main className="fixed inset-0 z-20 grid animate-fade place-items-center overflow-y-auto bg-ink/70 p-6" data-testid="results">
      <div className="w-full max-w-4xl animate-rise">
        <h1 className={cx('hudtext text-8xl font-extrabold', won ? 'text-strike' : 'text-bone')}>{won ? 'Victory' : 'Defeat'}</h1>
        <p className="hudtext mt-3 mb-6 text-lg">
          {ffa ? `${champion ?? 'Nobody'} wins the match.` : `${TEAM_NAME[result.winner as Team]} win ${Math.max(room.scoreAttackers, room.scoreDefenders)} to ${Math.min(room.scoreAttackers, room.scoreDefenders)}.`}
          {best && best.kills > 0 && !ffa ? ` Best player: ${best.name}, ${best.kills} ${best.kills === 1 ? 'kill' : 'kills'}.` : ''}
        </p>
        <Tables />
        <div className="mt-6 flex items-center justify-between gap-4">
          <p className="hudtext">{seconds > 0 ? `Next match in ${seconds}` : 'Next match is starting'}</p>
          <Button look="danger" className="bg-ink/80" disabled={busy} onClick={() => void actions.leave()}>Leave room</Button>
        </div>
      </div>
    </main>
  );
}

function Pause() {
  const { room, myIdx, busy } = useApp();
  return (
    <Dialog title="Paused" onClose={resume}>
      <div className="grid gap-2.5">
        <Button look="primary" size="lg" data-testid="resume" onClick={resume}>Back to the match</Button>
        <Button onClick={() => setApp({ overlay: 'loadout' })}>Change weapon</Button>
        {room?.mode === 'bomb' && <Button onClick={() => setApp({ overlay: 'team' })}>Change team</Button>}
        {room?.hostIdx === myIdx && <Button data-testid="pause-match" onClick={() => setApp({ overlay: 'match' })}>Match settings</Button>}
        <Button onClick={() => setApp({ overlay: 'settings' })}>Settings</Button>
        <Button onClick={() => void copy(location.href, 'Invite link copied')}>Copy invite link</Button>
        <Button look="danger" data-testid="pause-leave" disabled={busy} onClick={() => void actions.leave()}>Leave the match</Button>
      </div>
      <p className="mt-4 text-sm text-mute">The match keeps running while this menu is open.</p>
    </Dialog>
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
      <p className="mt-4 text-sm text-mute">Switching during a round takes you out until the next one.</p>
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

const TIPS = [
  'Stop before you shoot. Every weapon is far more accurate standing still.',
  'Hold Shift to walk. Nobody can hear you.',
  'Aim at head height while you move. A rifle headshot takes one round.',
  'Defusing takes six seconds. Clear the site first.',
  'The knife lets you run faster than any rifle.',
  'Firing shows you on the enemy radar.',
];

function Loading() {
  const { world, room } = useApp();
  return (
    <div className="fixed inset-0 z-30 flex flex-col justify-end bg-ink p-12" role="status" data-testid="loading">
      <h1 className="text-7xl font-extrabold">{room ? MAP_NAMES[room.map] : 'Project Strike'}</h1>
      <p className="mt-4 max-w-lg text-lg text-mute">{TIPS[(room?.code.charCodeAt(0) ?? 0) % TIPS.length]}</p>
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
          {overlay === 'loadout' && (
            <Dialog title="Primary weapon" onClose={resume} wide>
              <LoadoutPicker onPick={resume} />
              <p className="mt-4 text-sm text-mute">Your new weapon arrives the next time you spawn, or straight away before the round begins.</p>
            </Dialog>
          )}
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
