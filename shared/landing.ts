import { BALL_RADIUS, BALL_SPEED, DECK_RADIUS, DECK_THICKNESS, SHAFT_HEIGHT, SHAFT_RADIUS, TABLE_RADIUS, type Side } from './constants.ts';
import { trajectoryPoint, type Vec3 } from './ballistics.ts';
import type { Piece } from './castle.ts';
import { castleX, turn } from './spin.ts';
import { WATER_LEVEL, terrainHeight } from './terrain.ts';

/** A piece where it is now, in its castle's turning frame. */
export interface Posed { piece: Piece; p: Vec3; q: { x: number; y: number; z: number; w: number } }

/** Is a ball centred `x, y, z` from the middle of a piece, along the piece's own axes, touching it? */
function touches({ kind, hx, hy, hz }: Piece, x: number, y: number, z: number): boolean {
  const r = BALL_RADIUS, d = Math.hypot(x, z);
  if (kind === 'shaft') {
    const deck = SHAFT_HEIGHT / 2 + DECK_THICKNESS;
    if (y < -hy - r || y > deck + 1.6 + r) return false;
    return d < r + (y > deck + r ? 0.8 : y > hy - r ? DECK_RADIUS : SHAFT_RADIUS);
  }
  if (Math.abs(y) > hy + r) return false;
  if (kind === 'plinth') return d < hx + r;
  if (kind === 'roof') return d < (hx * Math.min(2 * hy, Math.max(0, hy - y))) / (2 * hy) + r;
  return Math.hypot(Math.max(0, Math.abs(x) - hx), Math.max(0, Math.abs(y) - hy), Math.max(0, Math.abs(z) - hz)) < r;
}

/**
 * Where a ball will land with `side`'s castle standing at `angle`, with `ground` set if it misses the
 * castle. Castles hold still once a shot is fired, so this is where it really goes.
 */
export function landing(side: Side, pieces: readonly Posed[], angle: number, from: Vec3, dir: Vec3, speed = BALL_SPEED): { at: Vec3; ground: boolean } | null {
  const step = 0.2 / speed, cx = castleX(side);
  for (let t = 0; t < 6; t += step) {
    const at = trajectoryPoint(from, dir, t, speed), out = Math.hypot(at.x - cx, at.z);
    if (out < TABLE_RADIUS + 6) {
      const f = turn(side, at, -angle);
      for (const { piece, p, q } of pieces) {
        const x = f.x - p.x, y = f.y - p.y, z = f.z - p.z;
        if (x * x + y * y + z * z > 40) continue;
        // Turn the offset by the opposite of q to get it along the piece's own axes.
        const a = 2 * (q.z * y - q.y * z), b = 2 * (q.x * z - q.z * x), c = 2 * (q.y * x - q.x * y);
        if (touches(piece, x + q.w * a + q.z * b - q.y * c, y + q.w * b + q.x * c - q.z * a, z + q.w * c + q.y * a - q.x * b)) return { at, ground: false };
      }
    }
    const floor = out < TABLE_RADIUS ? 0 : Math.max(WATER_LEVEL, terrainHeight(at.x, at.z));
    // The first metres pass over the shooter's own castle.
    if (at.y < floor + BALL_RADIUS && Math.abs(at.x + cx) > TABLE_RADIUS) return { at: { x: at.x, y: floor, z: at.z }, ground: true };
  }
  return null;
}
