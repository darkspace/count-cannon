import { TURN_RATE, type Side } from '../shared/constants.ts';
import { PIECES } from '../shared/castle.ts';
import type { CpuSkill } from '../shared/protocol.ts';
import { aimAt, faceOn, nearestTurn } from '../shared/spin.ts';
import type { Simulation } from './physics.ts';

interface Profile { think: [number, number]; correct: number; aim: [number, number]; focus: number; spread: number }

/** Times are in seconds; `focus` is how often it picks the best target rather than any; `spread` is the aiming error in metres at the enemy castle. */
const PROFILES: Record<CpuSkill, Profile> = {
  easy: { think: [15, 25], correct: 0.75, aim: [2.5, 4.5], focus: 0.35, spread: 1.9 },
  medium: { think: [8, 15], correct: 0.85, aim: [2, 3.5], focus: 0.65, spread: 1.1 },
  hard: { think: [5, 9], correct: 0.93, aim: [1.2, 2.2], focus: 0.95, spread: 0.55 },
};
export const CPU_NAMES: Record<CpuSkill, string> = { easy: 'Rusty the Robot', medium: 'Cogsworth the Robot', hard: 'Titan the Robot' };

const between = ([lo, hi]: [number, number]) => lo + Math.random() * (hi - lo);
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

export class Cpu {
  private p: Profile;
  constructor(skill: CpuSkill) { this.p = PROFILES[skill]; }

  /** Seconds until it solves a question; a wrong try costs it extra time, as it would a child. */
  thinkTime() { return between(this.p.think) + (Math.random() < this.p.correct ? 0 : between(this.p.think) * 0.6 + 2); }

  /**
   * Picks how far to turn the enemy's castle, how high to aim, and when to fire, in seconds from now. The best
   * target is one with nothing in the way, or else the one with the least wall left. If a wall is in the
   * way it aims for the target all the same, which wears that wall down.
   */
  chooseShot(sim: Simulation, side: Side, speed: number): { delay: number; turn: number; pitch: number } {
    const enemy = (1 - side) as Side, open = sim.openTargets(enemy), left = sim.targetsLeft(enemy), now = sim.angles[enemy];
    const wall = (id: number) => (open.includes(id) ? -1 : sim.wallLeft(id));
    const best = left.toSorted((a, b) => wall(a) - wall(b))[0]!;
    const target = PIECES[Math.random() < this.p.focus ? best : left[Math.floor(Math.random() * left.length)]!]!;
    // The cannon points straight, so an error sideways comes from how the castle is turned: its walls are 6 m out.
    const k = open.includes(target.id) ? 0.6 : 1, turn = nearestTurn(now, faceOn(target) + (gauss() * this.p.spread * k) / 6);
    const shot = aimAt(target, sim.pivot(side), faceOn(target), speed);
    return {
      turn, delay: Math.max(between(this.p.aim), Math.abs(turn - now) / TURN_RATE + 0.6),
      pitch: (shot?.aim.pitch ?? 0) + (gauss() * this.p.spread * k * 0.7) / 50,
    };
  }
}
