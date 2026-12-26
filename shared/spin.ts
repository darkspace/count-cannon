import { BALL_SPEED, CASTLE_X, type Side } from './constants.ts';
import { facing, solveAim, type Aim, type Vec3 } from './ballistics.ts';

/**
 * Each castle stands on a turntable, turned by the player shooting at it. Its pieces are simulated, sent
 * and stored in the castle's own turning frame, where standing walls are at rest; the "world" frame is
 * the one the valley and both cannons sit in. The two agree when the castle's angle is 0.
 */
export const castleX = (side: Side) => -facing(side) * CASTLE_X;

/** Turns a point about the middle of `side`'s castle. */
export function turn(side: Side, p: Vec3, angle: number): Vec3 {
  const cx = castleX(side), c = Math.cos(angle), s = Math.sin(angle), x = p.x - cx;
  return { x: cx + x * c + p.z * s, y: p.y, z: p.z * c - x * s };
}
export const toWorld = turn;
export const toFrame = (side: Side, p: Vec3, angle: number) => turn(side, p, -angle);

/** The same direction as `to`, written so that the way there from `from` is the shorter way round. */
export const nearestTurn = (from: number, to: number) => to - Math.round((to - from) / (2 * Math.PI)) * 2 * Math.PI;

/** The castle's angle that brings a target round to face the enemy. */
export const faceOn = ({ side, rotY }: { side: Side; rotY: number }) => (side === 0 ? 0 : Math.PI) - rotY;

/** How far a point in the world is turned away from the enemy, round the middle of `side`'s castle, in radians. */
export const turnedAway = (side: Side, at: Vec3) => Math.abs(Math.atan2(at.z, (at.x - castleX(side)) * facing(side)));

/**
 * The aim that hits a point on a castle standing at `angle`. `off` is how far that point is turned away
 * from the shooter, in radians. Walls are not considered.
 */
export function aimAt(target: Vec3 & { side: Side }, pivot: Vec3, angle: number, speed = BALL_SPEED): { aim: Aim; off: number } | null {
  const { side } = target, at = toWorld(side, target, angle), aim = solveAim((1 - side) as Side, pivot, at, speed);
  return aim && { aim, off: turnedAway(side, at) };
}
