import { useEffect, useRef } from 'react';
import { BombState, CRATE, eyeHeight, Phase, TICK_RATE, WEAPONS, wrapAngle, type ZoneSnap } from '@strike/shared';
import { game, type RemoteView } from '../game/game.ts';
import { app } from '../state/app.ts';
import { live, useHud } from '../state/hud.ts';
import { settings } from '../state/settings.ts';
import { drawIcon, type IconId } from './icons.tsx';
import { drawZone, floorPlan, PX } from './mapArt.tsx';
import { project } from './project.ts';

/** Run a drawing function every frame for as long as the component is mounted. */
export function useFrameLoop(fn: () => void): void {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => {
    let id = 0;
    const loop = (): void => { ref.current(); id = requestAnimationFrame(loop); };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, []);
}

const INK = '#0c1013', BONE = '#ebe8dc', SUPPLY = '#d3e86a', IMPOSTOR = '#ff5a4d';
export const HOLDER_COLOR: Record<ZoneSnap['holder'], string> = { none: BONE, attackers: '#e9b44c', defenders: '#62b1d8', contested: '#ff5b35' };

/** How high a crate still hangs. */
export const crateDrop = (land: number): number => Math.max(0, (land - game.serverTick) / (CRATE.fallSeconds * TICK_RATE)) * CRATE.fallHeight;

type Draw = CanvasRenderingContext2D;

/** An icon over a place in the world with a line of text under it, and an arrow when the place is out of view. */
function mark(g: Draw, w: number, h: number, at: { x: number; y: number; z: number }, o: { icon: IconId; color: string; size: number; text?: (dist: number) => string; edge?: boolean; near?: number; faint?: number }): void {
  // Marks for places out of sight stay clear of the panels at the top and the bottom.
  const m = project(game.cam, w, h, at, 90, Math.min(178, h * 0.25));
  if ((!m.inside && !o.edge) || m.dist < (o.near ?? 0)) return;
  const off = Math.hypot(m.x - w / 2, m.y - h / 2);
  g.save();
  // Aiming at something behind a mark must stay possible.
  g.globalAlpha *= Math.min(1, Math.max(o.faint ?? 0.2, off / 130));
  g.fillStyle = 'rgba(12,16,19,0.62)'; g.beginPath(); g.arc(m.x, m.y, o.size * 0.78, 0, 7); g.fill();
  drawIcon(g, o.icon, m.x, m.y, o.size, o.color);
  if (!m.inside) {
    const a = Math.atan2(m.y - h / 2, m.x - w / 2), r = o.size * 0.78 + 5;
    g.save(); g.translate(m.x, m.y); g.rotate(a);
    g.fillStyle = o.color; g.beginPath(); g.moveTo(r + 9, 0); g.lineTo(r, -7); g.lineTo(r, 7); g.closePath(); g.fill();
    g.restore();
  }
  if (o.text) {
    g.font = "700 15px 'Saira Condensed', sans-serif"; g.textAlign = 'center'; g.textBaseline = 'top'; g.lineJoin = 'round';
    const y = m.y + o.size * 0.78 + 3, t = o.text(m.dist);
    g.strokeStyle = 'rgba(12,16,19,0.8)'; g.lineWidth = 3.5; g.strokeText(t, m.x, y); g.fillStyle = BONE; g.fillText(t, m.x, y);
  }
  g.restore();
}

const metres = (d: number): string => `${Math.round(d)} m`;

/** The active zone, supply crates and, for impostors, each other. */
function drawMarks(g: Draw, w: number, h: number): void {
  const hud = useHud.getState();
  if (hud.scoreboard) return;
  const playing = hud.phase === Phase.Live || hud.phase === Phase.Planted || hud.phase === Phase.Warmup;
  g.save();
  // Whoever is blinded or inside a cloud loses these as well.
  g.globalAlpha = Math.max(0, 1 - live.flash) * (1 - live.fogged * 0.7);
  if (hud.scoped) { g.beginPath(); g.arc(w / 2, h / 2, h * 0.43, 0, 7); g.clip(); }
  if (playing) for (const c of game.items.crates) {
    const drop = crateDrop(c.land), falling = drop > 0;
    mark(g, w, h, { x: c.x, y: c.y + drop + 1.3, z: c.z }, {
      icon: 'crate', color: SUPPLY, size: falling ? 24 : 18, edge: falling, near: 4,
      text: (d) => (falling ? `Lands in ${Math.ceil((c.land - game.serverTick) / TICK_RATE)}` : metres(d)),
    });
  }
  const zone = game.zone, def = zone && game.map?.def.hotspots[zone.index];
  if (zone && def && hud.phase === Phase.Live && !hud.inZone) {
    const late = hud.zoneMoves <= 5 && Math.sin(game.time * 12) < 0;
    mark(g, w, h, { x: (def.x0 + def.x1) / 2, y: Math.max(def.y0, 0) + 1.8, z: (def.z0 + def.z1) / 2 }, { icon: 'hotspot', color: late ? '#5b6166' : HOLDER_COLOR[zone.holder], size: 30, edge: true, text: metres });
  }
  if (hud.role === 'impostor') for (const p of app().room?.players ?? []) {
    const r = p.role === 'impostor' && p.idx !== game.myIdx && game.remotes.get(p.idx);
    if (r) mark(g, w, h, { x: r.x, y: r.y + eyeHeight(r.crouch) + 0.62, z: r.z }, { icon: 'impostor', color: IMPOSTOR, size: 20, faint: 0.7, text: () => p.name });
  }
  g.restore();
}

function drawCrosshair(g: Draw, x: number, y: number): void {
  const s = settings(), v = game.view, scope = WEAPONS[v.id].ads.scope, aiming = v.ads > 0.6;
  if (v.id === 'knife' || (!aiming && !scope) || v.id === 'shotgun') {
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

function drawHit(g: Draw, x: number, y: number): void {
  const hit = game.time - live.hitAt;
  if (live.hitAt <= 0 || hit >= 0.32) return;
  const f = 1 - hit / 0.32, r = 6 + (1 - f) * 5 + (live.hitKill ? 3 : 0), l = live.hitKill ? 11 : 8;
  g.globalAlpha = f; g.lineCap = 'round';
  for (const [col, lw] of [['#000', 4], [live.hitKill ? '#ff4b3e' : live.hitHead ? '#ffc94b' : '#fff', 2]] as const) {
    g.strokeStyle = col; g.lineWidth = lw; g.beginPath();
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) { g.moveTo(x + a * r, y + b * r); g.lineTo(x + a * (r + l), y + b * (r + l)); }
    g.stroke();
  }
  g.globalAlpha = 1;
}

/** Arcs point at whoever is shooting; the edges flush red with recent damage. */
function drawHurt(g: Draw, w: number, h: number, x: number, y: number): void {
  let hurt = 0;
  for (const d of live.hurt) {
    const age = game.time - d.at;
    if (age > 1.4) continue;
    const f = 1 - age / 1.4;
    hurt = Math.max(hurt, f * f * Math.min(1, 0.35 + d.dmg / 70));
    if (Math.hypot(d.dx, d.dz) < 0.05) continue;
    const bearing = wrapAngle(Math.atan2(d.dx, d.dz) - live.yaw), a = -bearing - Math.PI / 2, wide = 0.2 + Math.min(0.35, d.dmg / 160);
    g.strokeStyle = `rgba(255,70,50,${f * 0.9})`; g.lineWidth = 9; g.lineCap = 'butt';
    g.beginPath(); g.arc(x, y, Math.min(w, h) * 0.2, a - wide, a + wide); g.stroke();
  }
  const low = game.alive ? Math.max(0, 1 - (useHud.getState().hp || 100) / 35) * 0.4 : 0, red = Math.max(hurt * 0.65, low);
  if (red <= 0.01) return;
  const e = g.createRadialGradient(x, y, h * 0.42, x, y, Math.hypot(x, y));
  e.addColorStop(0, 'rgba(140,10,0,0)'); e.addColorStop(1, `rgba(150,12,0,${red})`);
  g.fillStyle = e; g.fillRect(0, 0, w, h);
}

/** Everything that follows the picture frame by frame, on one canvas: marks, crosshair, hits and damage. */
export function Reticle() {
  const ref = useRef<HTMLCanvasElement>(null);
  useFrameLoop(() => {
    const c = ref.current!, w = innerWidth, h = innerHeight, k = Math.min(2, devicePixelRatio);
    if (c.width !== Math.round(w * k) || c.height !== Math.round(h * k)) { c.width = Math.round(w * k); c.height = Math.round(h * k); }
    const g = c.getContext('2d')!, x = Math.round(w / 2), y = Math.round(h / 2);
    g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, w, h);
    drawMarks(g, w, h);
    if (game.alive) drawCrosshair(g, x, y);
    drawHit(g, x, y);
    drawHurt(g, w, h, x, y);
  });
  return <canvas ref={ref} className="absolute inset-0 size-full" />;
}

/* ---------------- Radar ---------------- */

const RADAR = 176, SCALE = 3.1;

/** Another player gave their position away: by a loud shot, or because they are being shown through walls. */
const exposed = (r: RemoteView): boolean => r.revealedUntil > game.time || (game.time - (r.heardAt ?? -9) < 1.2 && Math.hypot(r.x - live.x, r.z - live.z) < 45);

const CLOUD = { smoke: '#c3cacd', eclipse: '#6a4fd8', fire: '#ff7a2a' };

export function Radar() {
  const ref = useRef<HTMLCanvasElement>(null);
  const area = useHud((s) => s.area);
  useFrameLoop(() => {
    const c = ref.current!, k = Math.min(2, devicePixelRatio), id = game.mapId;
    if (c.width !== RADAR * k) c.width = c.height = RADAR * k;
    const g = c.getContext('2d')!;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.fillStyle = INK; g.fillRect(0, 0, RADAR, RADAR);
    if (!id || !game.map) return;
    const plan = floorPlan(id), def = game.map.def, mid = RADAR / 2, tick = game.serverTick;
    const room = app().room, team = room?.players.find((p) => p.idx === game.myIdx)?.team ?? 'none', hud = useHud.getState();
    const cos = Math.cos(live.yaw), sin = Math.sin(live.yaw);
    /** Where a place falls on the radar, at least `pad` pixels from the edge. */
    const spot = (x: number, z: number, pad: number): [number, number, boolean] => {
      const dx = (x - live.x) * SCALE, dz = (z - live.z) * SCALE, px = mid + dx * cos - dz * sin, py = mid + dx * sin + dz * cos;
      const cx = Math.max(pad, Math.min(RADAR - pad, px)), cy = Math.max(pad, Math.min(RADAR - pad, py));
      return [cx, cy, cx === px && cy === py];
    };

    g.save(); g.translate(mid, mid); g.rotate(live.yaw); g.scale(SCALE, SCALE); g.translate(-live.x, -live.z);
    g.globalAlpha = 0.85; g.drawImage(plan, -def.size.x, -def.size.z, plan.width / PX, plan.height / PX); g.globalAlpha = 1;
    if (room?.mode === 'bomb') for (const z of Object.values(def.sites)) drawZone(g, z, '#ff5b35');
    const zone = game.zone, hot = zone && def.hotspots[zone.index];
    if (hot) drawZone(g, hot, HOLDER_COLOR[zone.holder], 0.7);
    for (const f of game.items.clouds) {
      if (tick < f.from || tick > f.until) continue;
      g.globalAlpha = 0.6; g.fillStyle = CLOUD[f.kind]; g.beginPath(); g.arc(f.x, f.z, f.r, 0, 7); g.fill(); g.globalAlpha = 1;
    }
    const dot = (x: number, z: number, col: string, r = 1.15): void => { g.fillStyle = INK; g.beginPath(); g.arc(x, z, r + 0.35, 0, 7); g.fill(); g.fillStyle = col; g.beginPath(); g.arc(x, z, r, 0, 7); g.fill(); };
    for (const r of game.remotes.values()) {
      // In Impostor mode only impostors have friends, and nobody is marked as an enemy: a loud shot is just somebody.
      const mate = room?.mode === 'impostor' ? hud.role === 'impostor' && room.players.some((p) => p.idx === r.idx && p.role === 'impostor') : team !== 'none' && r.team === team;
      if (mate) {
        dot(r.x, r.z, room?.mode === 'impostor' ? IMPOSTOR : team === 'attackers' ? '#e9b44c' : '#62b1d8');
        g.strokeStyle = BONE; g.lineWidth = 0.4; g.beginPath(); g.moveTo(r.x, r.z); g.lineTo(r.x - Math.sin(r.yaw) * 2.6, r.z - Math.cos(r.yaw) * 2.6); g.stroke();
      } else if (exposed(r)) dot(r.x, r.z, room?.mode === 'impostor' ? BONE : '#ff4b3e');
    }
    const b = game.bomb;
    if (b.state === BombState.Planted || (team === 'attackers' && b.state === BombState.Dropped)) {
      const on = b.state !== BombState.Planted || Math.sin(game.time * 9) > -0.2;
      g.fillStyle = on ? '#ff5b35' : '#5a1d10'; g.fillRect(b.x - 1.2, b.z - 1.2, 2.4, 2.4);
    }
    g.restore();

    // These stay upright. The ones worth a trip slide along the edge when they are out of range.
    for (const q of game.items.bodies) { const [x, y, near] = spot(q.x, q.z, 0); if (q.found && near) drawIcon(g, 'body', x, y, 15, '#aeb6ba'); }
    for (const q of game.items.crates) {
      const falling = tick < q.land, [x, y] = spot(q.x, q.z, 10);
      if (falling && Math.sin(game.time * 11) < -0.25) continue;
      g.fillStyle = INK; g.fillRect(x - 7, y - 7, 14, 14); drawIcon(g, 'crate', x, y, 12, SUPPLY);
    }
    g.font = "800 18px 'Saira Condensed', sans-serif"; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 3;
    if (room?.mode === 'bomb') for (const [name, z] of Object.entries(def.sites)) {
      const [x, y] = spot((z.x0 + z.x1) / 2, (z.z0 + z.z1) / 2, 12);
      g.strokeStyle = INK; g.strokeText(name, x, y); g.fillStyle = '#ff8a6b'; g.fillText(name, x, y);
    }
    if (hot) {
      const [x, y] = spot((hot.x0 + hot.x1) / 2, (hot.z0 + hot.z1) / 2, 11);
      g.fillStyle = 'rgba(12,16,19,0.75)'; g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); drawIcon(g, 'hotspot', x, y, 14, HOLDER_COLOR[zone.holder]);
    }
    // You: a fixed arrow in the middle.
    g.fillStyle = BONE; g.strokeStyle = INK; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(mid, mid - 7); g.lineTo(mid + 5, mid + 5); g.lineTo(mid, mid + 2); g.lineTo(mid - 5, mid + 5); g.closePath(); g.fill(); g.stroke();
  });
  return (
    <div className="hudblock absolute top-5 left-5">
      <canvas ref={ref} style={{ width: RADAR, height: RADAR }} className="border border-bone/25" />
      <p className="hudtext mt-1.5 h-5 text-sm font-medium">{area}</p>
    </div>
  );
}
