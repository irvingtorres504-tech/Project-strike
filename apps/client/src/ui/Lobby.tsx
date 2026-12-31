import { useState } from 'react';
import { IMPOSTOR, isRoundMode, isTeamMode, MAP_NAMES, MIN_PLAYERS, Phase, PLAYER_COLORS, type RoomOptions, type RosterEntry, type Team } from '@strike/shared';
import { input } from '../game/input.ts';
import { actions } from '../net/connection.ts';
import { toast, useApp } from '../state/app.ts';
import { Button, cx, Dialog, MODE_NAME, TEAM_NAME, TEAM_TEXT } from './kit.tsx';
import { LoadoutPicker } from './Loadout.tsx';
import { OptionsForm, rulesOf } from './menu.tsx';
import { openSettings } from './Settings.tsx';

/** The clipboard needs https. On a plain local address, copy through a temporary text field instead. */
export async function copy(text: string, done: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast(done); return; } catch { /* not available or refused */ }
  const field = document.createElement('textarea'), back = document.activeElement as HTMLElement | null;
  field.value = text; field.style.cssText = 'position:fixed;opacity:0';
  document.body.append(field); field.select();
  const ok = document.execCommand('copy');
  field.remove(); back?.focus();
  if (ok) toast(done); else toast(`Copy this yourself: ${text}`, true);
}

/** The host's settings for the room, opened from the lobby or in the middle of a match. */
export function MatchSettings({ onClose }: { onClose: () => void }) {
  const room = useApp((s) => s.room), busy = useApp((s) => s.busy);
  const [o, setO] = useState<RoomOptions | null>(() => {
    if (!room) return null;
    const { name, isPrivate, map, mode, maxPlayers, roundsToWin, dmMinutes, hotspotGoal } = room;
    return { name, isPrivate, map, mode, maxPlayers, roundsToWin, dmMinutes, hotspotGoal };
  });
  if (!room || !o) return null;
  const restart = o.map !== room.map || o.mode !== room.mode, playing = room.phase !== Phase.Warmup && room.phase !== Phase.Countdown;
  const later = !restart && playing && rulesOf(o) !== rulesOf(room);
  return (
    <Dialog title="Match settings" onClose={onClose} size="md" foot={
      <>
        <p className="text-sm text-mute" role="status">{restart ? 'Changing the map or mode restarts the match and brings everyone back to the lobby.' : later ? 'The new length applies from the next match.' : ''}</p>
        <div className="flex gap-3">
          <Button look="quiet" onClick={onClose}>Cancel</Button>
          <Button look="primary" disabled={busy} data-testid="save-match" onClick={() => { void actions.configure(o); onClose(); }}>Save changes</Button>
        </div>
      </>
    }>
      <OptionsForm value={o} onChange={(p) => setO({ ...o, ...p })} />
    </Dialog>
  );
}

/** The colour somebody wears in Impostor mode. */
export function Swatch({ idx }: { idx: number }) {
  const c = PLAYER_COLORS[idx];
  return c ? <span className="size-3.5 shrink-0 rounded-full border border-bone/60" style={{ background: c.hex }} title={c.name} /> : null;
}

function Row({ p, host, mine, color }: { p: RosterEntry; host: boolean; mine: boolean; color?: boolean }) {
  return (
    <li className={cx('flex h-10 items-center gap-3 border-t border-line px-4', mine && 'bg-bone/8', !p.connected && 'opacity-50')}>
      {color && <Swatch idx={p.idx} />}
      <span className="min-w-0 flex-1 truncate font-medium">{p.name}{mine && <span className="text-mute"> (you)</span>}</span>
      {host && <span className="text-sm text-mute">Host</span>}
      <span className={cx('text-sm', p.deployed && p.connected ? 'text-bone' : 'text-mute')}>{!p.connected ? 'Reconnecting' : p.deployed ? 'In the match' : 'In the lobby'}</span>
    </li>
  );
}

function TeamCard({ team, players }: { team: Exclude<Team, 'none'>; players: RosterEntry[] }) {
  const { room, myIdx, busy } = useApp();
  const mine = players.some((p) => p.idx === myIdx);
  return (
    <section className="border border-line bg-ink/85" data-testid={`team-${team}`}>
      <header className="flex h-13 items-center justify-between px-4">
        <h2 className={cx('text-2xl', TEAM_TEXT[team])}>{TEAM_NAME[team]} <span className="nums text-mute">{players.length}</span></h2>
        <Button size="sm" disabled={mine || busy} data-testid={`pick-${team}`} onClick={() => void actions.team(team)}>{mine ? 'Your team' : 'Switch here'}</Button>
      </header>
      <ul className="min-h-10">
        {players.map((p) => <Row key={p.idx} p={p} host={p.idx === room!.hostIdx} mine={p.idx === myIdx} />)}
        {!players.length && <li className="flex h-10 items-center border-t border-line px-4 text-mute">No one yet</li>}
      </ul>
    </section>
  );
}

export function Lobby() {
  const { room, myIdx, busy, world } = useApp();
  const [editing, setEditing] = useState(false);
  if (!room) return null;
  const { mode, players } = room, host = room.hostIdx === myIdx, me = players.find((p) => p.idx === myIdx), teams = isTeamMode(mode);
  const loaded = world.map === room.map, need = mode === 'impostor' ? IMPOSTOR.minPlayers : MIN_PLAYERS;
  const running = room.phase !== Phase.Warmup && room.phase !== Phase.Countdown;
  const deploy = async (): Promise<void> => { await actions.deploy(); void input.capture(); };
  const inOrder = (t: Team): RosterEntry[] => players.filter((p) => p.team === t);
  return (
    <main className="fixed inset-0 flex animate-fade flex-col bg-ink/60">
      <div className="flex min-h-0 flex-1 overflow-y-auto"><div className="m-auto grid w-full max-w-7xl gap-3 px-8 py-4">
        <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="hudtext truncate pb-1 text-5xl font-extrabold">{room.name}</h1>
            <p className="hudtext mt-1">{MODE_NAME[mode]} on {MAP_NAMES[room.map]}. {rulesOf(room)}, up to {room.maxPlayers} players{room.isPrivate ? ', private' : ''}.</p>
          </div>
          <div className="flex gap-2">
            {host && <Button data-testid="match-settings" onClick={() => setEditing(true)}>Match settings</Button>}
            <Button data-testid="lobby-controls" onClick={() => openSettings('controls')}>Controls</Button>
            <Button data-testid="lobby-settings" onClick={() => openSettings()}>Settings</Button>
            <Button look="danger" className="bg-ink/80" disabled={busy} data-testid="leave" onClick={() => void actions.leave()}>Leave room</Button>
          </div>
        </header>

        <section className="flex flex-wrap items-center gap-x-8 gap-y-3 border border-line bg-ink/85 px-5 py-2">
          <p className="font-cond text-5xl font-bold tracking-[0.18em] select-all" data-testid="room-code">{room.code}</p>
          <p className="min-w-60 flex-1 text-sm text-mute" data-testid="lobby-hint">
            {players.length >= need ? 'Share the code or the link to bring in more players.'
              : `${players.length === 1 ? 'You are the only one here. ' : ''}Send your friends the link, or read them the code. ${MODE_NAME[mode]} starts with ${need} players${teams ? ', one on each side' : ''}.`}
          </p>
          <div className="flex gap-2">
            <Button data-testid="copy-link" onClick={() => void copy(location.href, 'Invite link copied')}>Copy invite link</Button>
            <Button look="quiet" onClick={() => void copy(room.code, 'Code copied')}>Copy code</Button>
          </div>
        </section>

        <div className="grid items-start gap-3 lg:grid-cols-[22rem_minmax(0,1fr)]">
          {teams ? (
            <div className="grid gap-3"><TeamCard team="attackers" players={inOrder('attackers')} /><TeamCard team="defenders" players={inOrder('defenders')} /></div>
          ) : (
            <section className="border border-line bg-ink/85" data-testid="players">
              <h2 className="flex h-13 items-center gap-2 px-4 text-2xl">Players <span className="nums text-mute">{players.length}</span></h2>
              <ul>{players.map((p) => <Row key={p.idx} p={p} host={p.idx === room.hostIdx} mine={p.idx === myIdx} color={mode === 'impostor'} />)}</ul>
              {mode === 'impostor' && <p className="border-t border-line px-4 py-3 text-sm text-mute">Everyone wears their own colour. Roles are secret until the round ends.</p>}
            </section>
          )}
          <section className="border border-line bg-ink/85 px-5 py-3.5" aria-label="Loadout"><LoadoutPicker /></section>
        </div>
      </div></div>

      <footer className="shrink-0 border-t border-line bg-ink/90"><div className="mx-auto flex max-w-7xl items-center justify-end gap-6 px-8 py-3.5">
          <p className="hudtext max-w-md text-right text-sm" role="status">
            {!loaded ? (world.label && world.progress === 0 ? `${world.label}.` : `${world.label || 'Building the map'}. This takes a few seconds the first time.`)
              : running && me && !me.deployed ? `A match is being played. Enter now and you join it ${isRoundMode(mode) ? 'when the next round starts' : 'at once'}.` : ''}
          </p>
          <Button look="primary" size="lg" className="min-w-56" data-testid="deploy" disabled={busy || !loaded} onClick={() => void deploy()}>{loaded ? 'Enter the match' : `Loading ${Math.round(world.progress * 100)}%`}</Button>
      </div></footer>
      {editing && <MatchSettings onClose={() => setEditing(false)} />}
    </main>
  );
}
