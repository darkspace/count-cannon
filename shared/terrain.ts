import { CASTLE_X, TABLE_HEIGHT, TABLE_RADIUS } from './constants.ts';

export const TERRAIN_SIZE = 240;
/** Flat round ground that each turntable sits on. */
export const PLATEAU_RADIUS = TABLE_RADIUS + 1.8;
const PLATEAU_LEVEL = -TABLE_HEIGHT;
export const WATER_LEVEL = -5;

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Distance outside the nearest castle plateau; 0 when standing on it. */
export function plateauDistance(x: number, z: number): number {
  return Math.max(0, Math.hypot(Math.abs(x) - CASTLE_X, z) - PLATEAU_RADIUS);
}

/** Ground height, shared by the server's collision mesh and the client's landscape. */
export function terrainHeight(x: number, z: number): number {
  const d = plateauDistance(x, z);
  if (d === 0) return PLATEAU_LEVEL;
  const bumps = Math.sin(x * 0.13 + 1.3) * Math.cos(z * 0.11) + 0.5 * Math.sin(x * 0.31 + z * 0.23);
  const far = Math.hypot(x, z);
  const meadow = -2.6 + bumps * 0.8 + smooth(48, 105, far) * (7 + 5 * Math.sin(x * 0.045 + 0.6) * Math.cos(z * 0.05 + 0.4) + bumps * 2);
  const riverX = 4 * Math.sin(z * 0.045);
  const bank = 1 - smooth(4, 13, Math.abs(x - riverX));
  const outside = meadow * (1 - bank) + -7 * bank;
  // Slope the outer edge down to the plain, so the land does not end in a cliff.
  const edge = smooth(92, 119, Math.max(Math.abs(x), Math.abs(z)));
  const land = outside * (1 - edge) - 9 * edge;
  return PLATEAU_LEVEL + (land - PLATEAU_LEVEL) * smooth(0, 5, d);
}
