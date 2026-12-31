import type { MapId } from '../constants.ts';
import { CollisionWorld } from '../world.ts';
import type { MapDef, Zone } from './builder.ts';
import { desert } from './desert.ts';
import { downtown } from './downtown.ts';
import { industrial } from './industrial.ts';

export * from './builder.ts';

const BUILD: Record<MapId, () => MapDef> = { industrial, desert, downtown };
export const MAP_IDS: MapId[] = ['industrial', 'desert', 'downtown'];
export const MAP_NAMES: Record<MapId, string> = { industrial: 'Industrial District', desert: 'Desert Facility', downtown: 'Downtown Heights' };

export interface LoadedMap {
  def: MapDef;
  /** Solid to players: every box. */
  move: CollisionWorld;
  /** Solid to bullets, sight and light: everything except player clips. */
  rays: CollisionWorld;
}

const cache = new Map<MapId, LoadedMap>();

export function loadMap(id: MapId): LoadedMap {
  let m = cache.get(id);
  if (!m) {
    const def = BUILD[id]();
    m = { def, move: new CollisionWorld(def.boxes), rays: new CollisionWorld(def.boxes.filter((b) => !b.clip)) };
    cache.set(id, m);
  }
  return m;
}

export const inZone = (z: Zone, x: number, y: number, zz: number): boolean =>
  x > z.x0 && x < z.x1 && zz > z.z0 && zz < z.z1 && y > z.y0 && y < z.y1;

export function siteAt(def: MapDef, x: number, y: number, z: number): 'A' | 'B' | null {
  return inZone(def.sites.A, x, y, z) ? 'A' : inZone(def.sites.B, x, y, z) ? 'B' : null;
}

export function areaAt(def: MapDef, x: number, y: number, z: number): string {
  if (y < -1) return 'Tunnel';
  return def.areas.find((a) => x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1 && y < (a.y1 ?? Infinity))?.name ?? '';
}
