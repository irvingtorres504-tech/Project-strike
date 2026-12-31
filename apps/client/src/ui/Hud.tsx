import { useEffect, useRef } from 'react';
import { BombState, Phase, WEAPONS, wrapAngle, type RosterEntry, type Team, type WeaponId } from '@strike/shared';
import { game } from '../game/game.ts';
import { nameOf, useApp } from '../state/app.ts';
import { live, useHud, type FeedItem } from '../state/hud.ts';
import { settings, useSettings } from '../state/settings.ts';
import { clock, cx, TEAM_NAME, TEAM_TEXT } from './kit.tsx';
import { floorPlan, PX } from './mapArt.tsx';
import { WeaponArt } from './thumbs.tsx';

/** Run a drawing function every frame for as long as the component is mounted. */
function useFrameLoop(fn: () => void): void {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => {
    let id = 0;
    const loop = (): void => { ref.current(); id = requestAnimationFrame(loop); };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, []);
}

/** Crosshair, hit marker and damage direction, drawn on one canvas. */
function Reticle() {
  const ref = useRef<HTMLCanvasElement>(null);
  useFrameLoop(() => {
    const c = ref.current!, w = innerWidth, h = innerHeight, k = Math.min(2, devicePixelRatio);
    if (c.width !== Math.round(w * k) || c.height !== Math.round(h * k)) { c.width = Math.round(w * k); c.height = Math.round(h * k); }
    const g = c.getContext('2d')!;
    g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, w, h);
    const x = Math.round(w / 2), y = Math.round(h / 2), s = settings(), v = game.view, t = game.time;

    if (game.alive) {
      const scope = WEAPONS[v.id].ads.scope, aiming = v.ads > 0.6;
      const show = v.id === 'knife' || (!aiming && !scope) || (v.id === 'shotgun');
      if (show) {
        const gap = Math.round(s.crosshairGap + (v.id === 'knife' ? 3 : Math.min(90, live.spread))), l = s.crosshairSize;
        const arms: [number, number, number, number][] = [[x - 1, y - gap - l, 2, l], [x - 1, y + gap, 2, l], [x - gap - l, y - 1, l, 2], [x + gap, y - 1, l, 2]];
        if (s.crosshairDot) arms.push([x - 1, y - 1, 2, 2]);
        g.fillStyle = 'rgba(0,0,0,0.55)'; for (const a of arms) g.fillRect(a[0] - 1, a[1] - 1, a[2] + 2, a[3] + 2);
        g.fillStyle = s.crosshairColor; for (const a of arms) g.fillRect(...a);
      } else if (v.id === 'rifle' && aiming) {
        // The reflex sight's projected dot.
        g.fillStyle = 'rgba(255,60,40,0.3)'; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill();
        g.fillStyle = '#ff4a30'; g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill();
      }
    }

    const hit = t - live.hitAt;
    if (live.hitAt > 0 && hit < 0.32) {
      const f = 1 - hit / 0.32, r = 6 + (1 - f) * 5 + (live.hitKill ? 3 : 0), l = live.hitKill ? 11 : 8;
      g.globalAlpha = f; g.lineCap = 'round';
      for (const [col, lw] of [['#000', 4], [live.hitKill ? '#ff4b3e' : live.hitHead ? '#ffc94b' : '#fff', 2]] as const) {
        g.strokeStyle = col; g.lineWidth = lw; g.beginPath();
        for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) { g.moveTo(x + a * r, y + b * r); g.lineTo(x + a * (r + l), y + b * (r + l)); }
        g.stroke();
      }
      g.globalAlpha = 1;
    }

    // Arcs point at whoever is shooting; the edges flush red with recent damage.
    let hurt = 0;
    for (const d of live.hurt) {
      const age = t - d.at;
      if (age > 1.4) continue;
      const f = 1 - age / 1.4;
      hurt = Math.max(hurt, f * f * Math.min(1, 0.35 + d.dmg / 70));
      if (Math.hypot(d.dx, d.dz) < 0.05) continue;
      const bearing = wrapAngle(Math.atan2(d.dx, d.dz) - live.yaw), a = -bearing - Math.PI / 2, wide = 0.2 + Math.min(0.35, d.dmg / 160);
      g.strokeStyle = `rgba(255,70,50,${f * 0.9})`; g.lineWidth = 9; g.lineCap = 'butt';
      g.beginPath(); g.arc(x, y, Math.min(w, h) * 0.2, a - wide, a + wide); g.stroke();
    }
    const low = game.alive ? Math.max(0, 1 - (useHud.getState().hp || 100) / 35) * 0.4 : 0, red = Math.max(hurt * 0.65, low);
    if (red > 0.01) {
      const e = g.createRadialGradient(x, y, h * 0.42, x, y, Math.hypot(x, y));
      e.addColorStop(0, 'rgba(140,10,0,0)'); e.addColorStop(1, `rgba(150,12,0,${red})`);
      g.fillStyle = e; g.fillRect(0, 0, w, h);
    }
  });
  return <canvas ref={ref} className="absolute inset-0 size-full" />;
}

const RADAR = 176;

function Radar() {
  const ref = useRef<HTMLCanvasElement>(null);
  const area = useHud((s) => s.area);
  useFrameLoop(() => {
    const c = ref.current!, k = Math.min(2, devicePixelRatio), id = game.mapId;
    if (c.width !== RADAR * k) c.width = c.height = RADAR * k;
    const g = c.getContext('2d')!;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.fillStyle = '#0c1013'; g.fillRect(0, 0, RADAR, RADAR);
    if (!id || !game.map) return;
    const plan = floorPlan(id), def = game.map.def, scale = 3.1, mid = RADAR / 2;
    const room = useApp.getState().room, team = room?.players.find((p) => p.idx === game.myIdx)?.team ?? 'none';
    g.save(); g.translate(mid, mid); g.rotate(live.yaw); g.scale(scale, scale); g.translate(-live.x, -live.z);
    g.globalAlpha = 0.85; g.drawImage(plan, -def.size.x, -def.size.z, plan.width / PX, plan.height / PX); g.globalAlpha = 1;
    const dot = (x: number, z: number, col: string, r = 1.15): void => { g.fillStyle = '#0c1013'; g.beginPath(); g.arc(x, z, r + 0.35, 0, 7); g.fill(); g.fillStyle = col; g.beginPath(); g.arc(x, z, r, 0, 7); g.fill(); };
    for (const r of game.remotes.values()) {
      const friend = team !== 'none' && r.team === team;
      // Enemies give themselves away only by firing nearby.
      if (friend) {
        dot(r.x, r.z, team === 'attackers' ? '#e9b44c' : '#62b1d8');
        g.strokeStyle = '#ebe8dc'; g.lineWidth = 0.4; g.beginPath(); g.moveTo(r.x, r.z); g.lineTo(r.x - Math.sin(r.yaw) * 2.6, r.z - Math.cos(r.yaw) * 2.6); g.stroke();
      } else if (game.time - r.firedAt < 1.2 && Math.hypot(r.x - live.x, r.z - live.z) < 45) dot(r.x, r.z, '#ff4b3e');
    }
    const b = game.bomb;
    if (b.state === BombState.Planted || (team === 'attackers' && b.state === BombState.Dropped)) {
      const on = b.state !== BombState.Planted || Math.sin(game.time * 9) > -0.2;
      g.fillStyle = on ? '#ff5b35' : '#5a1d10'; g.fillRect(b.x - 1.2, b.z - 1.2, 2.4, 2.4);
    }
    g.restore();
    // Site letters stay upright and slide along the edge when the site is out of range.
    g.font = "800 18px 'Saira Condensed', sans-serif"; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 3;
    if (room?.mode === 'bomb') for (const [name, z] of Object.entries(def.sites)) {
      const dx = ((z.x0 + z.x1) / 2 - live.x) * scale, dz = ((z.z0 + z.z1) / 2 - live.z) * scale, cos = Math.cos(live.yaw), sin = Math.sin(live.yaw);
      const px = Math.max(12, Math.min(RADAR - 12, mid + dx * cos - dz * sin)), py = Math.max(12, Math.min(RADAR - 12, mid + dx * sin + dz * cos));
      g.strokeStyle = '#0c1013'; g.strokeText(name, px, py); g.fillStyle = '#ff8a6b'; g.fillText(name, px, py);
    }
    // You: a fixed arrow in the middle.
    g.fillStyle = '#ebe8dc'; g.strokeStyle = '#0c1013'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(mid, mid - 7); g.lineTo(mid + 5, mid + 5); g.lineTo(mid, mid + 2); g.lineTo(mid - 5, mid + 5); g.closePath(); g.fill(); g.stroke();
  });
  return (
    <div className="absolute top-5 left-5">
      <canvas ref={ref} style={{ width: RADAR, height: RADAR }} className="border border-bone/25" />
      <p className="hudtext mt-1.5 h-5 text-sm font-medium">{area}</p>
    </div>
  );
}

function Pips({ players, team }: { players: RosterEntry[]; team: Team }) {
  const list = players.filter((p) => p.team === team && p.deployed);
  return (
    <div className={cx('flex gap-1', team === 'attackers' && 'flex-row-reverse')} aria-label={`${list.filter((p) => p.alive).length} ${TEAM_NAME[team]} alive`}>
      {list.map((p) => <span key={p.idx} title={p.name} className={cx('h-1.5 w-5', p.alive ? (team === 'attackers' ? 'bg-atk' : 'bg-def') : 'bg-bone/20')} />)}
    </div>
  );
}

function TopBar() {
  const room = useApp((s) => s.room)!, myIdx = useApp((s) => s.myIdx);
  const { phase, seconds, bomb } = useHud();
  const planted = phase === Phase.Planted && bomb === BombState.Planted;
  const middle = (
    <p className={cx('nums w-28 text-center font-cond text-4xl leading-none font-bold', phase === Phase.Live && seconds >= 0 && seconds <= 10 && 'text-strike')} data-testid="timer">
      {planted ? <span className="animate-alarm text-2xl text-strike">Armed</span> : phase === Phase.Warmup ? <span className="text-2xl">Warm-up</span> : clock(seconds) || '–'}
    </p>
  );
  const status = phase === Phase.Warmup ? (room.mode === 'bomb' ? `Waiting for the other team. Room code ${room.code}` : `Waiting for another player. Room code ${room.code}`)
    : phase === Phase.Countdown ? 'Match starts soon' : phase === Phase.Freeze ? 'Get ready' : '';
  if (room.mode === 'deathmatch') {
    const order = [...room.players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths), top = order[0], mine = order.findIndex((p) => p.idx === myIdx);
    return (
      <div className="absolute top-5 left-1/2 -translate-x-1/2 text-center">
        <div className="flex items-center gap-5 bg-ink/75 px-5 py-2.5">
          <p className="w-36 truncate text-right"><span className="text-mute">Leader </span>{top?.name}</p>
          <p className="nums font-cond text-3xl font-bold">{top?.kills ?? 0}</p>{middle}
          <p className="nums font-cond text-3xl font-bold text-strike" data-testid="my-kills">{order[mine]?.kills ?? 0}</p>
          <p className="w-36 text-left"><span className="text-mute">You are </span>{mine + 1} of {order.length}</p>
        </div>
        {status && <p className="hudtext mt-2 text-sm">{status}</p>}
      </div>
    );
  }
  const score = (team: 'attackers' | 'defenders', n: number) => <p data-testid={`score-${team}`} className={cx('nums w-14 text-center font-cond text-4xl leading-none font-bold', TEAM_TEXT[team])}>{n}</p>;
  return (
    <div className="absolute top-5 left-1/2 -translate-x-1/2 text-center">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 bg-ink/75 px-4 py-2.5">
        <div className="flex items-center justify-end gap-2"><Pips players={room.players} team="attackers" />{score('attackers', room.scoreAttackers)}</div>
        {middle}
        <div className="flex items-center gap-2">{score('defenders', room.scoreDefenders)}<Pips players={room.players} team="defenders" /></div>
      </div>
      {status && <p className="hudtext mt-2 text-sm">{status}</p>}
    </div>
  );
}

export function WeaponMark({ w, className }: { w: FeedItem['weapon']; className?: string }) {
  return w === 'bomb' || w === 'fall' ? <span className="text-mute">{w === 'bomb' ? 'charge' : 'fall'}</span> : <WeaponArt id={w} className={className} />;
}

export function HeadIcon() {
  return <svg viewBox="0 0 16 16" className="size-4 text-strike" role="img" aria-label="Headshot"><path fill="currentColor" d="M8 1a5 5 0 0 0-5 5c0 1.8.9 3.2 2 4v2h6v-2c1.1-.8 2-2.2 2-4a5 5 0 0 0-5-5Zm0 2.6L9 5.4l2 .3-1.5 1.4.4 2L8 8.1l-1.9 1 .4-2L5 5.7l2-.3ZM5.5 13v2h1.3v-1.2h2.4V15h1.3v-2Z" /></svg>;
}

function Feed() {
  const feed = useHud((s) => s.feed);
  return (
    <ul className="absolute top-24 right-5 grid justify-items-end gap-1" data-testid="feed">
      {feed.map((f) => (
        <li key={f.id} className={cx('flex h-8 animate-fade items-center gap-2.5 bg-ink/75 px-3 text-sm font-medium', f.mine && 'outline outline-strike/80')}>
          {f.killer && f.killer !== f.victim && <span className={TEAM_TEXT[f.killerTeam]}>{f.killer}{f.assist && <span className="text-mute"> + {f.assist}</span>}</span>}
          <WeaponMark w={f.weapon} className="h-3.5 w-auto max-w-16" />
          {f.head && <HeadIcon />}
          <span className={TEAM_TEXT[f.victimTeam]}>{f.victim}</span>
        </li>
      ))}
    </ul>
  );
}

function Vitals() {
  const { hp, armor, shielded } = useHud();
  const low = hp <= 30;
  return (
    <div className="absolute bottom-6 left-6 bg-ink/75 px-5 py-3">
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
      </div>
      {shielded && <p className="mt-2 text-sm text-def">Spawn protection</p>}
    </div>
  );
}

function Ammo() {
  const { slot, primary, mag, reserve, reload, carrying } = useHud();
  const slots: WeaponId[] = [primary, 'pistol', 'knife'], held = slots[slot]!, def = WEAPONS[held], low = mag >= 0 && mag <= Math.ceil(def.mag * 0.25);
  return (
    <div className="absolute right-6 bottom-6 flex flex-col items-end gap-2">
      {carrying && <p className="bg-strike px-3 py-1 font-cond text-lg font-bold text-ink">You carry the charge</p>}
      <div className="flex items-end gap-6 bg-ink/75 px-5 py-3">
        <ol className="grid justify-items-end gap-1.5">
          {slots.map((id, i) => (
            <li key={id} className={cx('flex h-5 items-center gap-2.5 transition-opacity', i !== slot && 'opacity-40')}>
              <WeaponArt id={id} className="h-4 w-20 object-right" /><span className="nums w-2 text-xs">{i + 1}</span>
            </li>
          ))}
        </ol>
        <div className="w-40 text-right">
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

/** Contextual line under the crosshair: plant, defuse, reload. */
function Prompt() {
  const { action, progress, actor, mag, reserve, reload, notice } = useHud();
  const myIdx = useApp((s) => s.myIdx);
  const working = actor === myIdx && progress > 0;
  return (
    <div className="absolute top-[62%] left-1/2 grid -translate-x-1/2 justify-items-center gap-2 text-center">
      {working ? (
        <div className="w-64 bg-ink/80 px-4 py-3">
          <p className="mb-2 font-medium">{action === 'defuse' ? 'Defusing' : 'Planting'}. Keep holding E</p>
          <div className="h-2 bg-bone/15"><div className="h-full bg-strike" style={{ width: `${progress * 100}%` }} /></div>
        </div>
      ) : action ? <p className="hudtext text-lg">Hold <kbd className="bg-bone px-1.5 font-cond font-bold text-ink [text-shadow:none]">E</kbd> to {action === 'plant' ? 'plant the charge' : 'defuse the charge'}</p>
        : mag === 0 && reload === 0 ? <p className="hudtext text-lg">{reserve > 0 ? <>Press <kbd className="bg-bone px-1.5 font-cond font-bold text-ink [text-shadow:none]">R</kbd> to reload</> : 'Out of ammunition. Switch weapon'}</p> : null}
      {notice && <p className="hudtext animate-fade">{notice}</p>}
    </div>
  );
}

function BannerView() {
  const b = useHud((s) => s.banner);
  if (!b) return null;
  return (
    <div key={b.id} role="status" className="absolute top-[19%] left-1/2 w-max max-w-[90vw] -translate-x-1/2">
      <div className="animate-banner bg-ink/75 px-10 py-4 text-center">
        <p className={cx('font-cond text-5xl font-extrabold', TEAM_TEXT[b.tone])}>{b.title}</p>
        {b.sub && <p className="mt-1.5 text-lg">{b.sub}</p>}
      </div>
    </div>
  );
}

function Death() {
  const { death, respawn, spectating, phase } = useHud();
  const mode = useApp((s) => s.room?.mode);
  return (
    <div className="absolute bottom-[14%] left-1/2 w-max max-w-[90vw] -translate-x-1/2 animate-rise bg-ink/80 px-8 py-5 text-center" data-testid="death">
      {death && (
        <div className="flex items-center justify-center gap-3 font-cond text-3xl font-bold">
          {death.weapon === 'bomb' ? <span>Killed by the explosion</span> : !death.by ? <span>You fell</span> : (
            <><span>Killed by <span className={TEAM_TEXT[death.team]}>{death.by}</span></span><WeaponMark w={death.weapon} className="h-6 w-auto max-w-28" />{death.head && <HeadIcon />}</>
          )}
        </div>
      )}
      <p className={cx('text-mute', death && 'mt-2')}>
        {mode === 'deathmatch' ? (respawn > 0 ? `Back in ${respawn}` : 'Respawning')
          : spectating ? `Watching ${spectating}. Click for the next teammate.` : phase === Phase.RoundEnd ? 'Next round is about to start' : 'You are back next round'}
      </p>
    </div>
  );
}

function Scope() {
  return (
    <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_0,transparent_calc(43vh-2px),#000_43vh)]">
      <div className="absolute top-[7vh] left-1/2 h-[86vh] w-px bg-black" /><div className="absolute top-1/2 left-1/2 h-px w-[86vh] -translate-x-1/2 bg-black" />
      <div className="absolute top-1/2 left-1/2 h-[3px] w-[24vh] -translate-x-[43vh] -translate-y-px bg-black" /><div className="absolute top-1/2 left-1/2 h-[3px] w-[24vh] translate-x-[19vh] -translate-y-px bg-black" />
      <div className="absolute top-1/2 left-1/2 h-[24vh] w-[3px] -translate-x-px translate-y-[19vh] bg-black" />
      <div className="absolute top-1/2 left-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-strike" />
    </div>
  );
}

function Stats() {
  const { fps, ping } = useHud();
  return <p className="nums hudtext absolute top-[13.5rem] left-5 text-sm">{fps} fps, {ping} ms</p>;
}

export function Hud() {
  const alive = useHud((s) => s.alive), scoped = useHud((s) => s.scoped), result = useHud((s) => s.result);
  const actor = useHud((s) => (s.actor !== 255 && s.progress > 0 ? s.actor : 255)), bomb = useHud((s) => s.bomb);
  const { room, myIdx } = useApp();
  const stats = useSettings((s) => s.showStats);
  if (!room || result) return null;
  const mine = room.players.find((p) => p.idx === myIdx)?.team;
  return (
    <div className="pointer-events-none fixed inset-0 z-10 select-none" data-testid="hud">
      {scoped && <Scope />}
      <Reticle />
      <Radar />
      {stats && <Stats />}
      <TopBar />
      <Feed />
      <BannerView />
      {alive ? <><Vitals /><Ammo /><Prompt /></> : <Death />}
      {actor !== 255 && actor !== myIdx && mine === 'defenders' && bomb === BombState.Planted && <p className="hudtext absolute bottom-[34%] left-1/2 -translate-x-1/2">{nameOf(actor)} is defusing</p>}
    </div>
  );
}
