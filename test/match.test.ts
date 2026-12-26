import { beforeAll, describe, expect, it } from 'vitest';
import { Match, type Seat } from '../server/match.ts';
import { initPhysics } from '../server/physics.ts';
import { PIECES } from '../shared/castle.ts';
import { aimAt } from '../shared/spin.ts';
import { BALL_SPEED, POWER_SPEED, TICK_RATE } from '../shared/constants.ts';
import type { PlayerSettings, ServerMessage } from '../shared/protocol.ts';
import { solve as answerTo } from './bot.ts';

beforeAll(() => initPhysics());

function player() {
  const log: ServerMessage[] = [];
  const settings: PlayerSettings = { name: 'Sir Bold Badger', level: 1, topics: ['addsub'] };
  const seat: Seat = { settings, send: m => { log.push(m); }, sendBinary() {} };
  const last = <T extends ServerMessage['t']>(t: T) => log.findLast(m => m.t === t) as Extract<ServerMessage, { t: T }> | undefined;
  return { seat, log, last };
}
const solve = (prompt: string) => String(answerTo(prompt));
const run = (m: Match, seconds: number) => { for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) m.update(); };

describe('match', () => {
  it('goes countdown, question, aim, fire, then the next question 4 seconds later', () => {
    const a = player(), b = player();
    const m = new Match([a.seat, b.seat], null);
    run(m, 3.9);
    expect(a.last('question')).toBeUndefined();
    run(m, 0.2);
    const q = a.last('question')!.q;
    m.fire(0, 0);
    expect(a.last('fired')).toBeUndefined(); // no shot before a right answer
    m.answer(0, q.id, solve(q.prompt));
    expect(a.last('phase')!.phase).toBe('aim');
    expect(b.last('phase')!.phase).toBe('question'); // players do not take turns
    m.fire(0, 9);
    m.fire(0, 0);
    expect(b.log.filter(x => x.t === 'fired')).toHaveLength(1); // one ball per answer
    expect(m.players[0].pitch).toBeLessThan(1); // clamped
    expect(b.last('fired')!.vel.z).toBe(0); // straight ahead
    run(m, 3.9);
    expect(a.last('question')!.q.id).toBe(q.id);
    run(m, 0.2);
    expect(a.last('question')!.q.id).toBe(q.id + 1);
  });

  it('gives a hint and a second try, then shows the answer', () => {
    const a = player(), b = player();
    const m = new Match([a.seat, b.seat], null);
    run(m, 4.1);
    const q = a.last('question')!.q;
    m.answer(0, q.id, '9999');
    expect(a.last('result')).toMatchObject({ correct: false, final: false });
    expect(a.last('result')!.answer).toBeUndefined();
    m.answer(0, q.id, '9998');
    expect(a.last('result')).toMatchObject({ correct: false, final: true, answer: solve(q.prompt) });
    expect(a.last('phase')!.phase).toBe('review');
    run(m, 5.1);
    expect(a.last('question')!.q.id).toBe(q.id + 1);
  });

  it('gives a hint when asked, only for the question on show, at no cost', () => {
    const a = player(), b = player();
    const m = new Match([a.seat, b.seat], null);
    m.hint(0, 1);
    run(m, 4.1);
    const q = a.last('question')!.q;
    m.hint(0, q.id + 1);
    expect(a.last('hint')).toBeUndefined();
    m.hint(0, q.id);
    expect(a.last('hint')).toMatchObject({ id: q.id, hint: expect.any(String) });
    expect(b.last('hint')).toBeUndefined();
    m.answer(0, q.id, solve(q.prompt));
    expect(a.last('result')).toMatchObject({ correct: true, streak: 1 });
    expect(m.players[0].stats.firstTry).toBe(1);
    m.hint(0, q.id);
    expect(a.log.filter(x => x.t === 'hint')).toHaveLength(1);
  });

  it('ends when a player leaves, and resumes cleanly for a returning one', () => {
    const a = player(), b = player();
    const m = new Match([a.seat, b.seat], null);
    run(m, 4.1);
    m.setAway(1, true, 20_000);
    expect(a.last('away')).toMatchObject({ side: 1, away: true });
    b.log.length = 0;
    m.resume(1);
    expect(b.log.map(x => x.t)).toEqual(expect.arrayContaining(['start', 'phase', 'question']));
    m.forfeit(1);
    expect(a.last('over')).toMatchObject({ winner: 0, reason: 'left' });
  });

  it('pauses against the computer: nothing moves or counts until play carries on', () => {
    const a = player(), m = new Match([a.seat, { settings: null, send() {}, sendBinary() {} }], 'hard');
    run(m, 2);
    m.pause(0, true); // in the countdown
    run(m, 10);
    expect(a.last('question')).toBeUndefined();
    m.pause(0, false);
    run(m, 1.9);
    expect(a.last('question')).toBeUndefined();
    run(m, 0.2);
    const q = a.last('question')!.q, tick = m.sim.tick;
    m.pause(0, true);
    m.pause(0, true);
    expect(a.log.filter(x => x.t === 'paused').map(x => x.t === 'paused' && x.on)).toEqual([true, false, true]);
    run(m, 60);
    m.answer(0, q.id, solve(q.prompt));
    m.aim(0, 0.3);
    expect(m.sim.tick).toBe(tick);
    expect(m.players[1].stats.shots).toBe(0);
    expect(a.last('result')).toBeUndefined();
    a.log.length = 0;
    m.resume(0); // a page reload keeps the pause
    expect(a.log.at(-1)).toEqual({ t: 'paused', on: true });
    m.pause(0, false);
    m.answer(0, q.id, solve(q.prompt));
    expect(a.last('result')).toMatchObject({ correct: true });
    m.pause(0, true);
    m.fire(0, 0);
    expect(m.players[0].stats.shots).toBe(0);
    m.pause(0, false);
    m.fire(0, 0);
    run(m, 0.5);
    const ball = () => m.sim.changedBodies(true).at(-1)!, before = ball();
    m.pause(0, true);
    run(m, 5);
    expect(ball()).toEqual(before); // it hangs in the air
    m.pause(0, false);
    run(m, 30);
    expect(m.players[1].stats.shots).toBeGreaterThan(0);
  });

  it('cannot be paused with two people playing, or once it is over', () => {
    const a = player(), b = player(), m = new Match([a.seat, b.seat], null);
    m.pause(0, true);
    run(m, 4.1);
    expect(a.last('paused')).toBeUndefined();
    expect(b.last('question')).toBeDefined();
    const c = player(), n = new Match([c.seat, { settings: null, send() {}, sendBinary() {} }], 'easy');
    n.forfeit(0);
    n.pause(0, true);
    expect(c.last('paused')).toBeUndefined();
  });

  it('lets a player turn the enemy castle to any angle while aiming, and holds it still once they fire', () => {
    const a = player(), b = player(), m = new Match([a.seat, b.seat], null);
    run(m, 4.1);
    m.turn(0, 2);
    run(m, 1);
    expect(m.sim.angles).toEqual([0, 0]); // not before a right answer
    const q = a.last('question')!.q;
    m.answer(0, q.id, solve(q.prompt));
    for (const angle of [2, -1, 0.4]) {
      m.turn(0, angle);
      run(m, 4);
      expect(m.sim.angles[1]).toBeCloseTo(angle, 3);
    }
    m.turn(0, 0.4 + 2 * Math.PI - 0.3); // nearly all the way round is quicker backwards
    run(m, 1);
    expect(m.sim.angles[1]).toBeCloseTo(0.1, 2);
    m.turn(0, 2);
    run(m, 0.5);
    const at = m.sim.angles[1];
    expect(at).toBeGreaterThan(0.4);
    expect(at).toBeLessThan(1.6);
    m.fire(0, 0);
    m.turn(0, 2);
    run(m, 1);
    expect(m.sim.angles).toEqual([0, at]);
  });

  it('gives one power shot for each cone knocked off, with no question first', () => {
    const a = player(), b = player();
    const m = new Match([a.seat, b.seat], null);
    run(m, 4.1);
    const fire = (kind: 'roof' | 'plinth') => {
      expect(a.last('phase')!.phase).toBe('aim');
      m.turn(0, Math.PI / 4); // a corner, with its cone, comes round to face us
      run(m, 2);
      const shots = PIECES.filter(p => p.kind === kind && p.side === 1).map(p => aimAt(p, m.sim.pivot(0), m.sim.angles[1])!);
      m.fire(0, shots.sort((x, y) => x.off - y.off)[0]!.aim.pitch);
      const { vel, power } = a.last('fired')!;
      return { speed: Math.round(Math.hypot(vel.x, vel.y, vel.z)), power };
    };
    const q = a.last('question')!.q;
    m.answer(0, q.id, solve(q.prompt));
    expect(fire('roof')).toEqual({ speed: BALL_SPEED, power: false });
    run(m, 3.9); // sooner than a question would come
    expect(a.last('question')!.q.id).toBe(q.id);
    expect(a.last('power')).toMatchObject({ side: 0, shots: 1 });
    expect(b.last('power')).toMatchObject({ side: 0, shots: 1 });
    b.log.length = 0;
    m.resume(1);
    expect(b.log.filter(x => x.t === 'power')).toContainEqual({ t: 'power', side: 0, shots: 1 });
    expect(fire('plinth')).toEqual({ speed: POWER_SPEED, power: true });
    expect(a.last('power')).toMatchObject({ side: 0, shots: 0 });
    run(m, 4.1);
    expect(a.last('phase')!.phase).toBe('question');
    expect(a.last('question')!.q.id).toBe(q.id + 1);
  });

  it('interrupts a question for a free shot, then brings the same question back', () => {
    const a = player(), b = player(), m = new Match([a.seat, b.seat], null);
    run(m, 4.1);
    const q = a.last('question')!.q;
    m.answer(0, q.id, '9999'); // one wrong try already
    m['earnShot'](0);
    m['earnShot'](0);
    expect(a.last('phase')!.phase).toBe('aim');
    m.answer(0, q.id, solve(q.prompt));
    expect(a.last('result')!.correct).toBe(false); // too late for that one
    for (let i = 0; i < 2; i++) {
      expect(a.last('phase')!.phase).toBe('aim');
      m.fire(0, 0.5);
      expect(a.last('fired')!.power).toBe(true);
      run(m, 4.1);
    }
    expect(a.last('question')!.q).toEqual({ ...q, id: q.id + 1 });
    m.answer(0, q.id + 1, '9998');
    expect(a.last('result')).toMatchObject({ correct: false, final: true }); // the first try still counts
    expect(m.players[0].stats.asked).toBe(1);
  });

  it('gives the computer its free shots too', () => {
    const a = player(), m = new Match([a.seat, { settings: null, send() {}, sendBinary() {} }], 'easy');
    run(m, 4.1);
    m['earnShot'](1);
    expect(m.players[1].phase).toBe('aim');
    run(m, 6);
    expect(m.players[1].stats.shots).toBe(1);
    expect(a.last('fired')).toMatchObject({ side: 1, power: true });
  });

  it('lets the computer win against an idle player', () => {
    const a = player();
    const m = new Match([a.seat, { settings: null, send() {}, sendBinary() {} }], 'hard');
    for (let s = 0; s < 1200 && !m.over; s++) run(m, 1);
    expect(a.last('over')).toMatchObject({ winner: 1, reason: 'tower' });
    console.log(`hard computer won in ${(m.sim.tick / TICK_RATE / 60).toFixed(1)} min, ${m.players[1].stats.shots} shots`);
  });
});
