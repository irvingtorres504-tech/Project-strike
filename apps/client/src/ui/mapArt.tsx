import { useEffect, useRef } from 'react';
import { loadMap, MAP_NAMES, type GameMode, type MapId, type Zone } from '@strike/shared';
import { drawIcon } from './icons.tsx';

export const PX = 8;
const cache = new Map<MapId, HTMLCanvasElement>();

/** Floor plan drawn from the same boxes the game collides with. One metre is PX pixels, origin at the centre. */
export function floorPlan(id: MapId): HTMLCanvasElement {
  let c = cache.get(id);
  if (c) return c;
  const { def } = loadMap(id), w = def.size.x, h = def.size.z;
  c = document.createElement('canvas');
  c.width = w * 2 * PX; c.height = h * 2 * PX;
  const g = c.getContext('2d')!;
  g.scale(PX, PX); g.translate(w, h);
  g.fillStyle = '#39454c'; g.fillRect(-w, -h, w * 2, h * 2);
  // Low things first, then walls on top. Roofs and anything overhead are left out.
  const solid = def.boxes.filter((b) => !b.clip && b.y1 > 0.35 && b.y0 < 1.9).sort((a, b) => a.y1 - b.y1);
  for (const b of solid) {
    if (b.x1 - b.x0 > w * 1.8 && b.z1 - b.z0 > h * 1.8) continue;
    g.fillStyle = b.y1 < 1.3 ? '#5f6e76' : b.y1 < 2.8 ? '#8d9ca4' : '#c9d2d5';
    g.fillRect(b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0);
  }
  cache.set(id, c);
  return c;
}

/** Mark a zone on a canvas whose unit is one metre. */
export function drawZone(g: CanvasRenderingContext2D, z: Zone, color: string, line = 0.3): void {
  g.save();
  g.fillStyle = g.strokeStyle = color; g.lineWidth = line;
  g.strokeRect(z.x0, z.z0, z.x1 - z.x0, z.z1 - z.z0);
  g.globalAlpha *= 0.28; g.fillRect(z.x0, z.z0, z.x1 - z.x0, z.z1 - z.z0);
  g.restore();
}

/** The plan with the places that matter in a mode. */
export function MapPlan({ id, mode, className }: { id: MapId; mode: GameMode; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const draw = (): void => {
      const src = floorPlan(id), c = ref.current;
      if (!c) return;
      c.width = src.width; c.height = src.height;
      const g = c.getContext('2d')!, { size, sites, hotspots } = loadMap(id).def;
      const each = (z: Zone, mark: (x: number, y: number) => void): void => {
        g.save(); g.scale(PX, PX); g.translate(size.x, size.z); drawZone(g, z, '#ff5b35', 0.5); g.restore();
        mark(((z.x0 + z.x1) / 2 + size.x) * PX, ((z.z0 + z.z1) / 2 + size.z) * PX);
      };
      g.drawImage(src, 0, 0);
      g.fillStyle = '#fff'; g.font = "800 60px 'Saira Condensed', sans-serif"; g.textAlign = 'center'; g.textBaseline = 'middle';
      if (mode === 'bomb') for (const [name, z] of Object.entries(sites)) each(z, (x, y) => g.fillText(name, x, y));
      if (mode === 'hotspot') for (const z of hotspots) each(z, (x, y) => drawIcon(g, 'hotspot', x, y, 44, '#fff'));
    };
    void document.fonts.load("800 20px 'Saira Condensed'").then(draw, draw);
  }, [id, mode]);
  return <canvas ref={ref} role="img" aria-label={`Floor plan of ${MAP_NAMES[id]}`} className={className} />;
}
