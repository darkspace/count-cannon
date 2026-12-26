import { BALL_SPEED, BARREL_LENGTH, GRAVITY, PITCH_MAX, PITCH_MIN, YAW_LIMIT, clamp, type Side } from './constants.ts';

export interface Vec3 { x: number; y: number; z: number }
export interface Aim { yaw: number; pitch: number }

/** Side 1's castle is side 0's castle rotated half a turn, so x and z both flip. */
export const facing = (side: Side) => (side === 0 ? 1 : -1);

/** In battle the cannons only tilt. Players turn the enemy's castle instead of swinging the barrel. */
export const straight = (pitch: number): Aim => clampAim({ yaw: 0, pitch });

export function clampAim(aim: Aim): Aim {
  return { yaw: clamp(aim.yaw, -YAW_LIMIT, YAW_LIMIT), pitch: clamp(aim.pitch, PITCH_MIN, PITCH_MAX) };
}

/** World-space barrel direction. Positive yaw turns right from the gunner's point of view. */
export function aimDirection(side: Side, { yaw, pitch }: Aim): Vec3 {
  const f = facing(side);
  const c = Math.cos(pitch);
  return { x: f * c * Math.cos(yaw), y: Math.sin(pitch), z: f * c * Math.sin(yaw) };
}

export function muzzle(pivot: Vec3, dir: Vec3): Vec3 {
  return { x: pivot.x + dir.x * BARREL_LENGTH, y: pivot.y + dir.y * BARREL_LENGTH, z: pivot.z + dir.z * BARREL_LENGTH };
}

export function trajectoryPoint(from: Vec3, dir: Vec3, t: number, speed = BALL_SPEED): Vec3 {
  return {
    x: from.x + dir.x * speed * t,
    y: from.y + dir.y * speed * t - 0.5 * GRAVITY * t * t,
    z: from.z + dir.z * speed * t,
  };
}

/** The aim that drops a ball on `target`, or null if it is out of range or outside the turret's limits. */
export function solveAim(side: Side, pivot: Vec3, target: Vec3, speed = BALL_SPEED): Aim | null {
  const f = facing(side);
  const dx = (target.x - pivot.x) * f;
  const dz = (target.z - pivot.z) * f;
  const yaw = Math.atan2(dz, dx);
  const range = Math.hypot(dx, dz);
  let pitch = 0;
  // The muzzle moves as the barrel tilts, so refine a few times.
  for (let i = 0; i < 5; i++) {
    const gx = range - Math.cos(pitch) * BARREL_LENGTH;
    const y = target.y - pivot.y - Math.sin(pitch) * BARREL_LENGTH;
    const v2 = speed * speed;
    const disc = v2 * v2 - GRAVITY * (GRAVITY * gx * gx + 2 * y * v2);
    if (disc < 0 || gx <= 0) return null;
    pitch = Math.atan((v2 - Math.sqrt(disc)) / (GRAVITY * gx));
  }
  const aim = { yaw, pitch };
  const c = clampAim(aim);
  return c.yaw === yaw && c.pitch === pitch ? aim : null;
}
