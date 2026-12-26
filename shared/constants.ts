/** Units are metres, kilograms and seconds. Each castle's "local" frame faces +x, towards the enemy. */
export type Side = 0 | 1;

export const TICK_RATE = 60;
export const TICKS_PER_SNAPSHOT = 3; // 20 snapshots per second
export const GRAVITY = 9.81;

/** Distance from the middle of the valley to the centre of each castle. */
export const CASTLE_X = 26;

/** The round base each castle turns on. Its top is at height 0. The player shooting at a castle turns it. */
export const TABLE_RADIUS = 12;
export const TABLE_HEIGHT = 0.6;
/** The fastest a castle turns, in radians a second, so that it keeps up with a quick drag. */
export const TURN_RATE = (Math.PI * 2) / 3;

export const BALL_RADIUS = 0.45;
export const BALL_SPEED = 32;
/** Speed of a power shot, earned by knocking a flagged cone off the enemy castle. */
export const POWER_SPEED = BALL_SPEED * 3;
export const BALL_LIFETIME = 6; // seconds before a spent ball puffs away

/** Turret geometry, relative to the bottom of the tower shaft. */
export const SHAFT_HEIGHT = 7;
export const SHAFT_RADIUS = 1.3;
export const DECK_RADIUS = 2;
export const DECK_THICKNESS = 0.6;
export const PIVOT_ABOVE_SHAFT_BOTTOM = SHAFT_HEIGHT + DECK_THICKNESS + 0.95;
export const BARREL_LENGTH = 2.3;

export const YAW_LIMIT = (38 * Math.PI) / 180;
export const PITCH_MIN = (-12 * Math.PI) / 180;
/** Kept low on purpose: a steep lob would sail over the wall and make the wall pointless. */
export const PITCH_MAX = (30 * Math.PI) / 180;

export const COUNTDOWN_MS = 4000;
/** The next question arrives this long after a player's last shot. */
export const RELOAD_MS = 4000;
/** How long the correct answer stays on screen after a question is missed. */
export const REVIEW_MS = 5000;
export const RECONNECT_GRACE_MS = 20_000;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
