import { CASTLE_X, SHAFT_HEIGHT, type Side } from './constants.ts';
import { facing } from './ballistics.ts';

export type PieceKind = 'wall' | 'merlon' | 'tower' | 'cap' | 'roof' | 'plinth' | 'target' | 'shaft';

export interface Piece {
  id: number;
  side: Side;
  kind: PieceKind;
  /** Half extents. Roofs are cones and the plinth a drum (hx = radius); the shaft is a compound shape. */
  hx: number; hy: number; hz: number;
  /** Position of the centre and rotation about y, in the castle's turning frame (see spin.ts). */
  x: number; y: number; z: number; rotY: number;
  /** Part of the middle of a wall, which shields the target behind it. The wall meter counts these. */
  guard: boolean;
}

const COURSE = 1;
const CORNER = 6;         // corner tower centres sit at (±6, ±6)
const CORNER_HALF = 1.5;
const WALL_HALF_LEN = CORNER - CORNER_HALF;
const WALL_THICK = 1.2;
/** A hairline gap stops neighbouring blocks from starting out interpenetrating. */
const GAP = 0.012;

export const WALL_COURSES = 4;
export const CORNER_COURSES = 6;
/** The tower stands this high, on a plinth ringed by targets. */
export const BASE_HEIGHT = 2;
export const PLINTH_RADIUS = 1.35;
export const TARGETS = 4;
export const TARGET_RADIUS = 0.95;
/** A ball only counts if it comes at the front of a target, within this many radians either side: a 100 degree cone. */
export const TARGET_CONE = (50 * Math.PI) / 180;
const TARGET_OUT = 2.4;

function buildCastle(side: Side, firstId: number): Piece[] {
  const pieces: Piece[] = [];
  const f = facing(side);
  const add = (kind: PieceKind, x: number, y: number, z: number, hx: number, hy: number, hz: number, guard = false, turned = 0) => {
    pieces.push({
      id: firstId + pieces.length, side, kind, hx, hy, hz,
      x: -f * CASTLE_X + f * x, y, z: f * z, rotY: (side === 0 ? 0 : Math.PI) + turned, guard,
    });
  };

  /** Running-bond wall. `along` is the axis the wall runs along; `at` is its position on the other axis. */
  const wall = (along: 'x' | 'z', at: number, courses: number, blocks: number, guard: boolean) => {
    const len = (WALL_HALF_LEN * 2) / blocks;
    const put = (kind: PieceKind, a: number, y: number, halfLen: number, halfH: number) => {
      if (along === 'z') add(kind, at, y, a, WALL_THICK / 2, halfH, halfLen - GAP, guard && Math.abs(a) < 2.3);
      else add(kind, a, y, at, halfLen - GAP, halfH, WALL_THICK / 2, guard && Math.abs(a) < 2.3);
    };
    for (let c = 0; c < courses; c++) {
      const y = (c + 0.5) * COURSE;
      let a = -WALL_HALF_LEN;
      const lengths = c % 2 === 0
        ? Array<number>(blocks).fill(len)
        : [len / 2, ...Array<number>(blocks - 1).fill(len), len / 2];
      for (const l of lengths) {
        put('wall', a + l / 2, y, l / 2, COURSE / 2);
        a += l;
      }
    }
    const merlons = 5;
    for (let m = 0; m < merlons; m++) {
      const a = -WALL_HALF_LEN + ((m + 0.5) * WALL_HALF_LEN * 2) / merlons;
      put('merlon', a, courses * COURSE + 0.4, 0.5, 0.4);
    }
  };

  wall('z', CORNER, WALL_COURSES, 5, true);
  wall('z', -CORNER, WALL_COURSES, 4, true);
  wall('x', CORNER, WALL_COURSES, 4, true);
  wall('x', -CORNER, WALL_COURSES, 4, true);

  for (const sx of [1, -1]) for (const sz of [1, -1]) {
    const cx = sx * CORNER, cz = sz * CORNER;
    for (let c = 0; c < CORNER_COURSES; c++) {
      const y = (c + 0.5) * COURSE;
      for (const o of [-0.75, 0.75]) {
        // Alternate the direction of each layer so the layers lock together.
        if (c % 2 === 0) add('tower', cx + o, y, cz, 0.75 - GAP, COURSE / 2, CORNER_HALF - GAP);
        else add('tower', cx, y, cz + o, CORNER_HALF - GAP, COURSE / 2, 0.75 - GAP);
      }
    }
    add('cap', cx, CORNER_COURSES * COURSE + 0.25, cz, 1.7, 0.25, 1.7);
    add('roof', cx, CORNER_COURSES * COURSE + 0.5 + 1.2, cz, 1.6, 1.2, 1.6);
  }

  add('plinth', 0, BASE_HEIGHT / 2, 0, PLINTH_RADIUS, BASE_HEIGHT / 2, PLINTH_RADIUS);
  // One target behind the middle of each wall, facing outwards.
  for (let i = 0; i < TARGETS; i++) {
    const a = (i / TARGETS) * Math.PI * 2;
    add('target', Math.cos(a) * TARGET_OUT, 1.2, -Math.sin(a) * TARGET_OUT, 0.16, TARGET_RADIUS, TARGET_RADIUS, false, a);
  }
  add('shaft', 0, BASE_HEIGHT + SHAFT_HEIGHT / 2, 0, 0, SHAFT_HEIGHT / 2, 0);
  return pieces;
}

const left = buildCastle(0, 0);
/** Every piece of both castles. `PIECES[i].id === i`, on the server and on every client. */
export const PIECES: readonly Piece[] = [...left, ...buildCastle(1, left.length)];
const idOf = (side: Side, kind: PieceKind) => PIECES.find(p => p.kind === kind && p.side === side)!.id;
export const PLINTH_ID: Record<Side, number> = { 0: idOf(0, 'plinth'), 1: idOf(1, 'plinth') };
export const TARGET_IDS: Record<Side, number[]> = { 0: [], 1: [] };
for (const p of PIECES) if (p.kind === 'target') TARGET_IDS[p.side].push(p.id);
export const SHAFT_ID: Record<Side, number> = {
  0: idOf(0, 'shaft'),
  1: idOf(1, 'shaft'),
};
/** The wall in front of a target, with its battlements but not the corner towers. */
export function wallBefore(target: Piece): Piece[] {
  const out = outward(target), cx = -facing(target.side) * CASTLE_X;
  return PIECES.filter(p => p.side === target.side && (p.kind === 'wall' || p.kind === 'merlon') && (p.x - cx) * out.x + p.z * out.z > CORNER - 0.5);
}
/** The way a target faces, out of the castle. */
export const outward = (target: Piece) => ({ x: Math.cos(target.rotY), z: -Math.sin(target.rotY) });
/** Cannonballs use ids from here up. */
export const FIRST_BALL_ID = 1000;
