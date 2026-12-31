import type { WeaponId } from '@strike/shared';

export interface CustomWeapon {
  /** Path under apps/client/public, e.g. "/models/rifle.glb". */
  url: string;
  scale?: number;
  /** Euler angles in radians that make the barrel point along -Z. */
  rotation?: [number, number, number];
  /** Offset that puts the top of the grip at the origin. */
  offset?: [number, number, number];
  muzzle?: [number, number, number];
  sightY?: number;
  /** Where the right and left hands hold it. The left hand is on the handguard. */
  gripR?: [number, number, number];
  gripL?: [number, number, number];
  /** Names of nodes inside the file that the reload and firing animations should move. */
  magNode?: string;
  actionNode?: string;
}

/**
 * Drop professional .glb models into apps/client/public/models and list them here.
 * Anything not listed, or that fails to load, uses the built-in model.
 * See docs/ASSETS.md.
 */
export const CUSTOM_WEAPONS: Partial<Record<WeaponId, CustomWeapon>> = {};
