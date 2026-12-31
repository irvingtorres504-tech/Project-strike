import { useState } from 'react';
import { MAP_NAMES, Phase, PRIMARIES, WEAPONS, type PrimaryId, type RoomOptions, type RosterEntry, type Team } from '@strike/shared';
import { input } from '../game/input.ts';
import { actions } from '../net/connection.ts';
import { setApp, toast, useApp } from '../state/app.ts';
import { useSettings } from '../state/settings.ts';
import { Button, cx, Dialog, TEAM_NAME, TEAM_TEXT } from './kit.tsx';
import { MODE_NAME, OptionsForm } from './menu.tsx';
import { WeaponArt } from './thumbs.tsx';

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
  const [o, setO] = useState<RoomOptions | null>(() => room && { name: room.name, isPrivate: room.isPrivate, map: room.map, mode: room.mode, maxPlayers: room.maxPlayers, roundsToWin: room.roundsToWin, dmMinutes: room.dmMinutes });
  if (!room || !o) return null;
  const restart = o.map !== room.map || o.mode !== room.mode, playing = room.phase !== Phase.Warmup && room.phase !== Phase.Countdown;
  const later = !restart && playing && (o.roundsToWin !== room.roundsToWin || o.dmMinutes !== room.dmMinutes);
  return (
    <Dialog title="Match settings" onClose={onClose} wide>
      <OptionsForm value={o} onChange={(p) => setO({ ...o, ...p })} />
      {restart && <p className="mt-4 text-sm text-mute">Changing the map or mode restarts the match and brings everyone back to the lobby.</p>}
      {later && <p className="mt-4 text-sm text-mute">The new length applies from the next match.</p>}
      <div className="mt-6 flex justify-end gap-3">
        <Button look="quiet" onClick={onClose}>Cancel</Button>
        <Button look="primary" disabled={busy} data-testid="save-match" onClick={() => { void actions.configure(o); onClose(); }}>Save changes</Button>
      </div>
    </Dialog>
  );
}

export function LoadoutPicker({ onPick }: { onPick?: () => void }) {
  const primary = useSettings((s) => s.primary);
  const bar = (label: string, v: number) => (
    <div className="grid grid-cols-[4.2rem_1fr] items-center gap-2 text-xs text-mute">{label}<span className="h-1 bg-line"><span className="block h-full bg-bone" style={{ width: `${Math.max(6, Math.min(100, v * 100))}%` }} /></span></div>
  );
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" role="radiogroup" aria-label="Primary weapon">
      {PRIMARIES.map((id: PrimaryId) => {
        const w = WEAPONS[id];
        return (
          <button key={id} type="button" role="radio" aria-checked={primary === id} data-testid={`weapon-${id}`} onClick={() => { void actions.loadout(id); onPick?.(); }}
            className={cx('flex flex-col border-2 bg-plate p-3 text-left transition-colors', primary === id ? 'border-strike' : 'border-line hover:border-mute')}>
            <WeaponArt id={id} full className="mb-2 h-12 w-full" />
            <span className="font-cond text-2xl leading-none font-bold">{w.name}</span>
            <span className="mt-1 mb-2 text-sm text-mute">{w.kind}</span>
            <span className="mb-3 text-sm leading-snug">{w.blurb}</span>
            <span className="mt-auto grid gap-1">
              {bar('Damage', (w.damage * w.pellets) / 130)}{bar('Fire rate', w.rpm / 900)}{bar('Mobility', (w.moveFactor - 0.7) / 0.3)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Row({ p, host, mine }: { p: RosterEntry; host: boolean; mine: boolean }) {
  return (
    <li className={cx('flex h-10 items-center gap-3 border-t border-line px-4', mine && 'bg-bone/8', !p.connected && 'opacity-50')}>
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
      <header className="flex h-14 items-center justify-between px-4">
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
  const host = room.hostIdx === myIdx, me = room.players.find((p) => p.idx === myIdx);
  const loaded = world.map === room.map, others = room.players.length - 1;
  const running = room.phase !== Phase.Warmup && room.phase !== Phase.Countdown;
  const deploy = async (): Promise<void> => { await actions.deploy(); void input.capture(); };
  const inOrder = (t: Team): RosterEntry[] => room.players.filter((p) => p.team === t);
  return (
    <main className="fixed inset-0 flex animate-fade flex-col bg-ink/60">
      <div className="min-h-0 flex-1 overflow-y-auto"><div className="mx-auto grid max-w-6xl gap-4 px-8 py-6">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div className="min-w-0">
            <h1 className="hudtext truncate text-5xl font-extrabold">{room.name}</h1>
            <p className="hudtext mt-2">{MODE_NAME[room.mode]} on {MAP_NAMES[room.map]}. {room.mode === 'bomb' ? `First to ${room.roundsToWin} rounds` : `${room.dmMinutes} minutes`}, up to {room.maxPlayers} players{room.isPrivate ? ', private' : ''}.</p>
          </div>
          <div className="flex gap-2">
            {host && <Button onClick={() => setEditing(true)}>Match settings</Button>}
            <Button onClick={() => setApp({ settingsOpen: true })}>Settings</Button>
            <Button look="danger" className="bg-ink/80" disabled={busy} data-testid="leave" onClick={() => void actions.leave()}>Leave room</Button>
          </div>
        </header>

        <section className="flex flex-wrap items-center gap-x-8 gap-y-3 border border-line bg-ink/85 px-5 py-3">
          <p className="font-cond text-5xl font-bold tracking-[0.18em] select-all" data-testid="room-code">{room.code}</p>
          <p className="min-w-60 flex-1 text-sm text-mute">{others ? 'Share the code or the link to bring in more players.' : 'You are the only one here. Send a friend the link, or read them the code. The match starts once both sides have someone.'}</p>
          <div className="flex gap-2">
            <Button data-testid="copy-link" onClick={() => void copy(location.href, 'Invite link copied')}>Copy invite link</Button>
            <Button look="quiet" onClick={() => void copy(room.code, 'Code copied')}>Copy code</Button>
          </div>
        </section>

        {room.mode === 'bomb' ? (
          <div className="grid gap-4 md:grid-cols-2"><TeamCard team="attackers" players={inOrder('attackers')} /><TeamCard team="defenders" players={inOrder('defenders')} /></div>
        ) : (
          <section className="border border-line bg-ink/85">
            <h2 className="px-4 py-4 text-2xl">Players <span className="nums text-mute">{room.players.length}</span></h2>
            <ul className="md:grid md:grid-cols-2">{room.players.map((p) => <Row key={p.idx} p={p} host={p.idx === room.hostIdx} mine={p.idx === myIdx} />)}</ul>
          </section>
        )}

        <section>
          <h2 className="hudtext mb-3 text-2xl">Primary weapon</h2>
          <LoadoutPicker />
          <p className="hudtext mt-2 text-sm">Everyone also carries the {WEAPONS.pistol.name} pistol and a {WEAPONS.knife.name} knife.</p>
        </section>
      </div></div>

      <footer className="shrink-0 border-t border-line bg-ink/90"><div className="mx-auto flex max-w-6xl items-center justify-end gap-6 px-8 py-4">
          <p className="hudtext max-w-md text-right text-sm" role="status">
            {!loaded ? (world.label && world.progress === 0 ? `${world.label}.` : `${world.label || 'Building the map'}. This takes a few seconds the first time.`) : running && me && !me.deployed ? 'A match is being played. You can enter now; in Classic Bomb you spawn next round.' : ''}
          </p>
          <Button look="primary" size="lg" className="min-w-56" data-testid="deploy" disabled={busy || !loaded} onClick={() => void deploy()}>{loaded ? 'Enter the match' : `Loading ${Math.round(world.progress * 100)}%`}</Button>
      </div></footer>
      {editing && <MatchSettings onClose={() => setEditing(false)} />}
    </main>
  );
}
