import type { Side } from './constants.ts';
import type { Vec3 } from './ballistics.ts';

export type Level = 1 | 2 | 3;
export const TOPICS = ['times', 'addsub', 'measure', 'logic'] as const;
export type Topic = (typeof TOPICS)[number];

export type Visual =
  | { type: 'array'; rows: number; cols: number }
  | { type: 'groups'; groups: number; size: number }
  | { type: 'fraction'; parts: number; shaded: number }
  | { type: 'compare'; a: [number, number]; b: [number, number] }
  | { type: 'rect'; w: number; h: number; unit: string; grid: boolean }
  | { type: 'clock'; h: number; m: number }
  | { type: 'line'; from: number; to: number; at: number }
  /**
   * Small pictures (see tiles.ts) in a row, or in rows of `across`. Null is the one to work out and `mark`
   * rings one. `link` goes between two pictures and says how the first becomes the second.
   */
  | { type: 'tiles'; tiles: (string | null)[]; across?: number; mark?: number; link?: 'same' | 'mirror' | 'turn' }
  /** Balanced scales, each with a picture on both sides. Null is the side to work out. */
  | { type: 'scales'; scales: [string, string | null][] }
  /** Sums written with pictures, such as `#star.red.1.0 + #star.red.1.0 = 10`. */
  | { type: 'sums'; sums: string[] }
  /** Numbers going into a machine and what comes out. */
  | { type: 'machine'; pairs: [number, number][]; ask: number };

/** Longer answers are ignored. Picture answers are the longest, at about 25 letters. */
export const MAX_ANSWER = 40;

/** What a player sees. The answer is not sent until the question is over. */
export interface QuestionView {
  id: number;
  topic: Topic;
  prompt: string;
  /** Present for multiple choice, as text or tile codes (see tiles.ts); otherwise the player types a number. */
  choices?: string[];
  unit?: string;
  visual?: Visual;
}

export interface PlayerSettings { name: string; level: Level; topics: Topic[] }
export type CpuSkill = 'easy' | 'medium' | 'hard';

export interface MissedQuestion { prompt: string; answer: string }
export interface PlayerStats {
  correct: number; firstTry: number; asked: number; shots: number; hits: number; bestStreak: number;
  byTopic: Partial<Record<Topic, { asked: number; firstTry: number }>>;
  missed: MissedQuestion[];
}

export type Phase = 'countdown' | 'question' | 'review' | 'aim' | 'reload' | 'over';

export type ClientMessage =
  | { t: 'hello'; token?: string }
  | { t: 'cpu'; me: PlayerSettings; skill: CpuSkill }
  | { t: 'quick'; me: PlayerSettings }
  | { t: 'create'; me: PlayerSettings }
  | { t: 'join'; me: PlayerSettings; code: string }
  | { t: 'leave' }
  | { t: 'answer'; id: number; value: string }
  /** Asks for help with a question. */
  | { t: 'hint'; id: number }
  /** How far the barrel tilts, in radians. Cannons always point straight ahead. */
  | { t: 'aim'; pitch: number }
  /** Turns the enemy's castle towards an angle (see spin.ts), while aiming. */
  | { t: 'turn'; angle: number }
  | { t: 'fire'; pitch: number }
  /** Only battles against the computer can be paused. */
  | { t: 'pause'; on: boolean }
  | { t: 'rematch' };

/** The server's answer to `hello`. The token gets a player back into the same battle after losing the connection. */
export type Welcome = { t: 'welcome'; token: string; resumed: boolean };

export type ServerMessage =
  | { t: 'waiting'; code?: string }
  | { t: 'error'; message: string }
  | { t: 'start'; side: Side; names: [string, string]; cpu: boolean; online: boolean; pitches: [number, number] }
  /** `ms` is how long this phase lasts, where it has a fixed length. */
  | { t: 'phase'; phase: Phase; ms?: number }
  | { t: 'question'; q: QuestionView }
  | { t: 'hint'; id: number; hint: string; visual?: Visual }
  | { t: 'result'; correct: boolean; final: boolean; streak: number; answer?: string; hint?: string; visual?: Visual }
  | { t: 'aim'; side: Side; pitch: number }
  | { t: 'fired'; side: Side; ball: number; pos: Vec3; vel: Vec3; power: boolean }
  /** How many power shots a player has waiting. */
  | { t: 'power'; side: Side; shots: number }
  | { t: 'hit'; piece: number; side: Side; pos: Vec3; speed: number }
  | { t: 'land'; pos: Vec3; water: boolean }
  | { t: 'gone'; ids: number[] }
  /** `open` lists the targets that can be hit when they come round to face the enemy. */
  | { t: 'walls'; walls: [number, number]; open: number[] }
  /** A target was hit. `left` is how many that castle still has; the rest is for the slow-motion replay. */
  | { t: 'target'; side: Side; piece: number; left: number; ball: number; pos: Vec3; tick: number }
  /** The wall in front of target `piece` is about to fall. */
  | { t: 'collapse'; side: Side; piece: number }
  | { t: 'away'; side: Side; away: boolean; ms?: number }
  | { t: 'paused'; on: boolean }
  | { t: 'over'; winner: Side; reason: 'tower' | 'left'; stats: [PlayerStats, PlayerStats] }
  | { t: 'rematch'; side: Side }
  | { t: 'left' };

// --- Binary snapshots: u32 tick, 2 x f32 castle angles, then per body u16 id, 3 x i16 position, 4 x i16 rotation ---

/** Castle pieces are in their castle's turning frame (see spin.ts); towers and cannonballs are in the world's. */
export interface BodyState { id: number; px: number; py: number; pz: number; qx: number; qy: number; qz: number; qw: number }

const HEAD_BYTES = 12;
const BODY_BYTES = 16;
const POS_SCALE = 250; // 4 mm steps, +/-131 m
const ROT_SCALE = 32767;

export function encodeSnapshot(tick: number, angles: readonly [number, number], bodies: readonly BodyState[]): Uint8Array {
  const view = new DataView(new ArrayBuffer(HEAD_BYTES + bodies.length * BODY_BYTES));
  view.setUint32(0, tick);
  view.setFloat32(4, angles[0]); view.setFloat32(8, angles[1]);
  let o = HEAD_BYTES;
  const pos = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v * POS_SCALE)));
  const rot = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * ROT_SCALE);
  for (const b of bodies) {
    view.setUint16(o, b.id);
    view.setInt16(o + 2, pos(b.px)); view.setInt16(o + 4, pos(b.py)); view.setInt16(o + 6, pos(b.pz));
    view.setInt16(o + 8, rot(b.qx)); view.setInt16(o + 10, rot(b.qy)); view.setInt16(o + 12, rot(b.qz)); view.setInt16(o + 14, rot(b.qw));
    o += BODY_BYTES;
  }
  return new Uint8Array(view.buffer);
}

export function decodeSnapshot(data: ArrayBuffer): { tick: number; angles: [number, number]; bodies: BodyState[] } {
  const view = new DataView(data);
  const bodies: BodyState[] = [];
  for (let o = HEAD_BYTES; o + BODY_BYTES <= view.byteLength; o += BODY_BYTES) {
    bodies.push({
      id: view.getUint16(o),
      px: view.getInt16(o + 2) / POS_SCALE, py: view.getInt16(o + 4) / POS_SCALE, pz: view.getInt16(o + 6) / POS_SCALE,
      qx: view.getInt16(o + 8) / ROT_SCALE, qy: view.getInt16(o + 10) / ROT_SCALE, qz: view.getInt16(o + 12) / ROT_SCALE, qw: view.getInt16(o + 14) / ROT_SCALE,
    });
  }
  return { tick: view.getUint32(0), angles: [view.getFloat32(4), view.getFloat32(8)], bodies };
}
