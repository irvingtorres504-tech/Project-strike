import type { AbilityId, NadeId, PowerId, Role } from '@strike/shared';
import { cx } from './kit.tsx';

/**
 * The game's own icon set, on a 24 by 24 grid. Each one is a list of outlines: a plain string is filled, and a pair
 * is drawn with a line of that width. The same outlines serve the interface and the canvases of the radar and markers.
 */
type Shape = string | [string, number];

const LEVER = 'M9.5 3.5h5v3.4h-5zM15.3 3.3h2.9l2.6 6.2-1.7.8-2.3-4.8h-1.5z';

const ICONS = {
  /* Streak abilities */
  overdrive: [['M4.9 18.2a8.6 8.6 0 1 1 14.2 0', 2.6], 'M10.3 12.1 18 7.2l-4.2 8a2.2 2.2 0 1 1-3.5-3.1z'],
  aegis: ['M12 1.8 20.8 5v6.3c0 5.2-3.5 8.9-8.8 10.9-5.3-2-8.8-5.7-8.8-10.9V5zM12 5 6.2 7.1v4.2c0 3.5 2.2 6.1 5.8 7.7z'],
  recon: [['M1.9 12C5 7.2 8.3 5 12 5s7 2.2 10.1 7c-3.1 4.8-6.4 7-10.1 7S5 16.8 1.9 12z', 2.2], 'M12 8.3a3.7 3.7 0 1 0 0 7.4 3.7 3.7 0 0 0 0-7.4z', ['M12 1v2.2M12 20.8V23', 2.2]],
  airstrike: ['M12 1.5c1 1.3 1.5 3.6 1.5 6.7l8.5 5.6v2.4l-8.4-2-.5 4.3 2.5 1.9v1.9L12 21.3l-3.6 1v-1.9l2.5-1.9-.5-4.3-8.4 2v-2.4l8.5-5.6c0-3.1.5-5.4 1.5-6.7z'],
  blink: ['M15.5 4.5 23 12l-7.5 7.5L8 12z', ['M9.5 4 1.5 12l8 8', 2.2]],
  phantom: ['M12 1.7c-4.9 0-7.5 3.7-7.5 8.7v12l3.1-2.5 2.2 2.4 2.2-2.4 2.2 2.4 2.2-2.4 3.1 2.5v-12c0-5-2.6-8.7-7.5-8.7zM7.8 9.6l3.2 1.7v1.9H8.9zM16.2 9.6 13 11.3v1.9h2.1z'],
  /* Crate powers */
  dash: ['M12.5 4.5 22.5 12l-10 7.5v-4.8H8V9.3h4.5z', ['M1.5 7.5h6.2M1.5 12h3.7M1.5 16.5h6.2', 2.2]],
  updraft: ['M12 1.5 20 10.5h-4.7V16H8.7v-5.5H4z', ['M5 19.2h14M8 22.8h8', 2.2]],
  mend: ['M9 2.5h6V9h6.5v6H15v6.5H9V15H2.5V9H9z'],
  eclipse: ['M12 1.8a10.2 10.2 0 1 0 0 20.4 10.2 10.2 0 0 0 0-20.4zM14.3 5a7 7 0 1 1 0 14 7 7 0 0 1 0-14z', 'M14.3 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  ember: ['M12.7 1.5c.8 4.2-6.7 6.9-6.7 13.4 0 4.2 2.7 7.1 6.2 7.1s6.3-2.7 6.3-6.5c0-3.2-1.7-5-2.5-7.2-.6 1.4-1.3 2.1-2.3 2.5.7-4 .5-7.5-1-9.3zM12.2 19.8c-1.5 0-2.7-1.2-2.7-2.9 0-1.8 1.6-2.7 2.3-4.3 1.5 1.3 3.2 2.6 3.2 4.5 0 1.6-1.2 2.7-2.8 2.7z'],
  sonar: ['M12 9.3a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4z', ['M7.4 17a6.8 6.8 0 0 1 0-10M16.6 7a6.8 6.8 0 0 1 0 10M4 20.3a11.5 11.5 0 0 1 0-16.6M20 3.7a11.5 11.5 0 0 1 0 16.6', 2.2]],
  /* Grenades */
  frag: [LEVER, 'M12 7.6c-4.2 0-7 3.1-7 7.4s2.8 7.4 7 7.4 7-3.1 7-7.4-2.8-7.4-7-7.4zM11.2 9.2v4.6H6.8c.3-2.4 1.9-4.2 4.4-4.6zM12.8 9.2c2.5.4 4.1 2.2 4.4 4.6h-4.4zM6.8 15.6h4.4v5c-2.6-.4-4.3-2.4-4.4-5zM12.8 15.6h4.4c-.1 2.6-1.8 4.6-4.4 5z'],
  flash: [LEVER, 'M7 8h10v14.5H7zM12 10.3l-1.2 3.6-3 1.3 3 1.3L12 20.2l1.2-3.7 3-1.3-3-1.3z'],
  smoke: ['M12.4 14.2a4 4 0 0 1-.8-7.9 5 5 0 0 1 8.9-1.4 4.7 4.7 0 0 1-.9 9.3z', 'M2 12.6h7.6v10H2zM2 15.6v1.8h7.6v-1.8z', 'M4 9.4h3.6v2.2H4z'],
  /* Things in the world */
  crate: [['M12 2.6 21 7v10l-9 4.4L3 17V7z', 2.2], ['M3.4 7.2 12 11.4l8.6-4.2M12 11.4v9.6', 2.2]],
  body: ['M4.6 10.3a2.9 2.9 0 1 0 0 5.8 2.9 2.9 0 0 0 0-5.8z', 'M8.8 10.8h5l8.2 3.1v2.3h-6.7l-1.5-1.2H8.8z', ['M1.5 19.4h21', 2.2]],
  gun: ['M1.5 6.5h20.8v4.8h-9l-1 3.4H9.6L8 20.2H3l2-8.9H1.5zM10.4 11.3l-.5 1.7h1.2l.5-1.7z'],
  hotspot: [['M12 1.8 22.2 12 12 22.2 1.8 12z', 2.4], 'M12 7.3 16.7 12 12 16.7 7.3 12z'],
  /* Impostor roles: a person, a magnifying glass and a mask */
  innocent: ['M12 2.5a4.6 4.6 0 1 0 0 9.2 4.6 4.6 0 0 0 0-9.2z', 'M3.5 21.5c0-5 3.4-8.1 8.5-8.1s8.5 3.1 8.5 8.1z'],
  detective: [['M10 3.2a6.8 6.8 0 1 0 0 13.6 6.8 6.8 0 0 0 0-13.6z', 2.6], ['M15 15l6.5 6.5', 4]],
  impostor: ['M1.5 7C5 5.2 8.5 4.3 12 4.3s7 .9 10.5 2.7c.4 7-2.2 12.2-6.3 12.2-2.2 0-2.8-2-4.2-2s-2 2-4.2 2C3.7 19.2 1.1 14 1.5 7zM5 9.7l5.8 2.2c-.9 2.3-5 2.1-5.8-2.2zM19 9.7l-5.8 2.2c.9 2.3 5 2.1 5.8-2.2z'],
  /* Interface */
  sprint: [['M4 4.5 11.5 12 4 19.5M12.5 4.5 20 12l-7.5 7.5', 3]],
  warn: ['M12 2.2 23.5 21.8H.5zM10.8 9v6.2h2.4V9zM10.8 16.7v2.4h2.4v-2.4z'],
  check: [['M3.5 12.8 9 18.3 20.5 6', 3.4]],
} satisfies Record<AbilityId | PowerId | NadeId | Role | string, Shape[]>;
export type IconId = keyof typeof ICONS;

/** `label` names the icon for screen readers. Leave it out when the words next to it already do. */
export function Icon({ id, className, label }: { id: IconId; className?: string; label?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cx('shrink-0', className)} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {(ICONS[id] as Shape[]).map((s, i) => (typeof s === 'string'
        ? <path key={i} d={s} fill="currentColor" fillRule="evenodd" />
        : <path key={i} d={s[0]} fill="none" stroke="currentColor" strokeWidth={s[1]} strokeLinejoin="round" />))}
    </svg>
  );
}

const paths = new Map<IconId, { path: Path2D; line: number }[]>();

/** Draw an icon centred on a point of a canvas. */
export function drawIcon(g: CanvasRenderingContext2D, id: IconId, x: number, y: number, size: number, color: string): void {
  let list = paths.get(id);
  if (!list) { list = (ICONS[id] as Shape[]).map((s) => (typeof s === 'string' ? { path: new Path2D(s), line: 0 } : { path: new Path2D(s[0]), line: s[1] })); paths.set(id, list); }
  g.save();
  g.translate(x - size / 2, y - size / 2); g.scale(size / 24, size / 24);
  g.fillStyle = g.strokeStyle = color; g.lineJoin = 'round';
  for (const { path, line } of list) if (line) { g.lineWidth = line; g.stroke(path); } else g.fill(path, 'evenodd');
  g.restore();
}
