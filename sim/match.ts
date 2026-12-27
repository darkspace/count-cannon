import {
  BALL_SPEED, COUNTDOWN_MS, POWER_SPEED, RELOAD_MS, REVIEW_MS, TICKS_PER_SNAPSHOT, TICK_RATE, type Side,
} from '../shared/constants.ts';
import { straight } from '../shared/ballistics.ts';
import {
  MAX_ANSWER, encodeSnapshot, type ClientMessage, type CpuSkill, type Phase, type PlayerSettings, type PlayerStats, type ServerMessage,
} from '../shared/protocol.ts';
import { CPU_NAMES, Cpu } from './cpu.ts';
import { Simulation } from './physics.ts';
import { QuestionPicker, isCorrect, toHint, toView, type Question } from './questions.ts';

export interface Seat {
  /** Null for the computer. */
  settings: PlayerSettings | null;
  send(message: ServerMessage): void;
  sendBinary(data: Uint8Array): void;
}
export const CPU_SEAT: Seat = { settings: null, send() {}, sendBinary() {} };

interface Player {
  seat: Seat;
  phase: Phase;
  /** Ticks until the phase ends by itself; null when it waits for the player. */
  timer: number | null;
  picker: QuestionPicker;
  question: Question | null;
  questionId: number;
  tries: number;
  streak: number;
  pitch: number;
  /** Power shots earned by knocking off cones and not yet fired. */
  power: number;
  /** Shots earned the same way that need no question first. */
  free: number;
  /** A question that a free shot interrupted. It comes back afterwards. */
  held: Question | null;
  stats: PlayerStats;
  away: boolean;
}

const ticks = (ms: number) => Math.round((ms / 1000) * TICK_RATE);
/** Time to see a cone fall before the free shot it earns. */
const FREE_SHOT_MS = 400;
const START_PITCH = 0.04;

/** One battle: runs the physics and moves each player, independently, through question → aim → reload. */
export class Match {
  readonly sim = new Simulation();
  readonly players: [Player, Player];
  over = false;
  /** Ticks since the battle ended. */
  overFor = 0;
  private paused = false;
  private cpu: Cpu | null;
  private cpuTurn: { from: number; to: number; total: number } | null = null;
  private walls: [number, number] = [1, 1];
  private open: number[] = [];
  private settleTicks = 0;
  private skill: CpuSkill | null;
  private hitBalls = new Set<number>();
  private result: ServerMessage | null = null;

  constructor(seats: [Seat, Seat], skill: CpuSkill | null) {
    this.skill = skill;
    this.cpu = skill ? new Cpu(skill) : null;
    this.players = [this.makePlayer(seats[0]), this.makePlayer(seats[1])];
    for (const side of [0, 1] as const) {
      seats[side].send(this.startMessage(side));
      this.setPhase(side, 'countdown', COUNTDOWN_MS);
    }
  }

  private makePlayer(seat: Seat): Player {
    return {
      seat, phase: 'countdown', timer: null,
      picker: new QuestionPicker(seat.settings?.level ?? 2, seat.settings?.topics ?? ['times']),
      question: null, questionId: 0, tries: 0, streak: 0, pitch: START_PITCH, power: 0, free: 0, held: null, away: false,
      stats: { correct: 0, firstTry: 0, asked: 0, shots: 0, hits: 0, bestStreak: 0, byTopic: {}, missed: [] },
    };
  }

  private startMessage(side: Side): ServerMessage {
    const name = (s: Side) => this.players[s].seat.settings?.name ?? CPU_NAMES[this.skill ?? 'easy'];
    return { t: 'start', side, names: [name(0), name(1)], cpu: !!this.cpu, online: !this.cpu, pitches: [this.players[0].pitch, this.players[1].pitch] };
  }

  private broadcast(message: ServerMessage) {
    for (const p of this.players) p.seat.send(message);
  }

  private setPhase(side: Side, phase: Phase, ms?: number) {
    const p = this.players[side];
    p.phase = phase;
    p.timer = ms === undefined ? null : ticks(ms);
    p.seat.send({ t: 'phase', phase, ...(ms !== undefined && { ms }) });
  }

  // --- Player actions. Each is ignored unless it fits the player's current phase. ---

  /** Does what a player's message asks. It comes from a browser, so nothing in it can be trusted. */
  handle(side: Side, msg: ClientMessage) {
    switch (msg.t) {
      case 'answer': if (typeof msg.value === 'string' && msg.value.length <= MAX_ANSWER) this.answer(side, msg.id, msg.value); return;
      case 'hint': this.hint(side, msg.id); return;
      case 'aim':
      case 'fire': if (Number.isFinite(msg.pitch)) this[msg.t](side, msg.pitch); return;
      case 'turn': if (Number.isFinite(msg.angle)) this.turn(side, msg.angle); return;
      case 'pause': this.pause(side, msg.on === true); return;
    }
  }

  answer(side: Side, id: number, value: string) {
    const p = this.players[side], q = p.question;
    if (this.paused || p.phase !== 'question' || !q || id !== p.questionId) return;
    p.tries++;
    const correct = isCorrect(q, value);
    const first = p.tries === 1;
    if (first) {
      const topic = (p.stats.byTopic[q.topic] ??= { asked: 0, firstTry: 0 });
      p.stats.asked++; topic.asked++;
      if (correct) { p.stats.firstTry++; topic.firstTry++; }
      else p.stats.missed.push({ prompt: describe(q), answer: q.answer + (q.unit ? ` ${q.unit}` : '') });
    }
    if (correct) {
      p.stats.correct++;
      p.streak = first ? p.streak + 1 : 0;
      p.stats.bestStreak = Math.max(p.stats.bestStreak, p.streak);
      p.picker.record(q, first, true);
      p.question = null;
      p.seat.send({ t: 'result', correct: true, final: true, streak: p.streak });
      this.setPhase(side, 'aim');
      return;
    }
    p.streak = 0;
    // Typed answers get a hint and a second go. With choices, a second go would reward guessing.
    if (first && !q.choices) {
      p.seat.send({ t: 'result', correct: false, final: false, streak: 0, ...toHint(q) });
      return;
    }
    p.picker.record(q, false, false);
    p.question = null;
    const visual = q.hintVisual ?? q.visual;
    p.seat.send({ t: 'result', correct: false, final: true, streak: 0, answer: q.answer, hint: q.hint, ...(visual && { visual }) });
    this.setPhase(side, 'review', REVIEW_MS);
  }

  /** Help with the question on show. Using it costs nothing. */
  hint(side: Side, id: number) {
    const p = this.players[side], q = p.question;
    if (this.paused || p.phase !== 'question' || !q || id !== p.questionId) return;
    p.seat.send({ t: 'hint', id, ...toHint(q) });
  }

  aim(side: Side, pitch: number) {
    const p = this.players[side];
    if (this.paused || p.phase === 'countdown' || p.phase === 'over') return;
    p.pitch = straight(pitch).pitch;
    this.players[1 - side]!.seat.send({ t: 'aim', side, pitch: p.pitch });
  }

  /** Turns the enemy's castle, to choose which side of it to shoot at. */
  turn(side: Side, angle: number) {
    if (!this.paused && this.players[side].phase === 'aim') this.sim.turnCastle((1 - side) as Side, angle);
  }

  fire(side: Side, pitch: number) {
    const p = this.players[side];
    if (this.paused || p.phase !== 'aim') return;
    p.pitch = straight(pitch).pitch;
    p.stats.shots++;
    const power = p.power > 0;
    this.sim.holdCastle((1 - side) as Side); // The ball goes where the player saw it would.
    const shot = this.sim.fire(side, straight(p.pitch), power);
    this.players[1 - side]!.seat.send({ t: 'aim', side, pitch: p.pitch });
    this.broadcast({ t: 'fired', side, ball: shot.id, pos: shot.pos, vel: shot.vel, power });
    if (power) this.setPower(side, p.power - 1);
    this.setPhase(side, 'reload', RELOAD_MS);
  }

  /** Stops everything where it is. With two people playing, one could not fairly hold up the other. */
  pause(side: Side, on: boolean) {
    if (!this.cpu || this.over || on === this.paused) return;
    this.paused = on;
    this.players[side].seat.send({ t: 'paused', on });
  }

  /** A flagged cone came down: a power shot, straight away and with no question. */
  private earnShot(side: Side) {
    const p = this.players[side];
    this.setPower(side, p.power + 1);
    p.free++;
    if (p.phase === 'aim') return; // Already about to fire, so the free shot comes next.
    if (p.phase !== 'question') { p.timer = Math.min(p.timer ?? Infinity, ticks(FREE_SHOT_MS)); return; }
    p.held = p.question;
    p.question = null;
    this.next(side);
  }

  /** After a shot or a missed question: a free shot if there is one, or else another question. */
  private next(side: Side) {
    const p = this.players[side], isCpu = !p.seat.settings;
    if (p.free > 0) {
      p.free--;
      if (isCpu) this.cpuAim(side); else this.setPhase(side, 'aim');
    } else if (isCpu) this.setPhase(side, 'question', this.cpu!.thinkTime() * 1000);
    else this.ask(side);
  }

  private cpuAim(side: Side) {
    const p = this.players[side], { delay, turn, pitch } = this.cpu!.chooseShot(this.sim, side, p.power ? POWER_SPEED : BALL_SPEED);
    this.setPhase(side, 'aim', delay * 1000);
    this.turn(side, turn);
    this.cpuTurn = { from: p.pitch, to: straight(pitch).pitch, total: p.timer! };
  }

  private setPower(side: Side, shots: number) {
    this.players[side].power = shots;
    this.broadcast({ t: 'power', side, shots });
  }

  // --- Connection changes ---

  setAway(side: Side, away: boolean, ms?: number) {
    this.players[side].away = away;
    this.players[1 - side]!.seat.send({ t: 'away', side, away, ...(ms !== undefined && { ms }) });
  }

  /** Sends everything a returning player needs to carry on. */
  resume(side: Side) {
    const p = this.players[side];
    p.seat.send(this.startMessage(side));
    const removed = this.sim.removedPieces();
    if (removed.length) p.seat.send({ t: 'gone', ids: removed });
    p.seat.sendBinary(encodeSnapshot(this.sim.tick, this.sim.angles, this.sim.changedBodies(true)));
    p.seat.send({ t: 'walls', walls: this.walls, open: this.open });
    for (const s of [0, 1] as const) p.seat.send({ t: 'power', side: s, shots: this.players[s].power });
    p.seat.send({ t: 'phase', phase: p.phase, ...(p.timer !== null && { ms: (p.timer / TICK_RATE) * 1000 }) });
    if (p.question) p.seat.send({ t: 'question', q: toView(p.question, p.questionId) });
    if (this.result) p.seat.send(this.result);
    if (this.paused) p.seat.send({ t: 'paused', on: true });
    this.setAway(side, false);
  }

  /** The player who left is already back at the menu, so only the other one hears about it. */
  forfeit(side: Side) {
    this.players[side].seat = { settings: this.players[side].seat.settings, send() {}, sendBinary() {} };
    this.finish((1 - side) as Side, 'left');
  }

  private finish(winner: Side, reason: 'tower' | 'left') {
    if (this.over) return;
    this.over = true;
    for (const side of [0, 1] as const) this.setPhase(side, 'over');
    this.result = { t: 'over', winner, reason, stats: [this.players[0].stats, this.players[1].stats] };
    this.broadcast(this.result);
  }

  // --- Simulation ---

  update() {
    // Nobody else is waiting in a computer match, so hold it while the player is disconnected.
    if (this.paused || (this.cpu && this.players[0].away)) return;
    if (this.over && ++this.overFor > 20 * TICK_RATE) return;
    for (const event of this.sim.step()) {
      if (event.type === 'hit') {
        if (event.piece.side !== event.ballSide) {
          this.settleTicks = 10 * TICK_RATE;
          if (!this.hitBalls.has(event.ball)) { this.hitBalls.add(event.ball); this.players[event.ballSide].stats.hits++; }
        }
        this.broadcast({ t: 'hit', piece: event.piece.id, side: event.ballSide, pos: event.pos, speed: event.speed });
      } else if (event.type === 'land') this.broadcast({ t: 'land', pos: event.pos, water: event.water });
      else if (event.type === 'gone') { this.settleTicks = Math.max(this.settleTicks, TICK_RATE); this.broadcast({ t: 'gone', ids: event.ids }); }
      else if (event.type === 'target') this.broadcast({ t: 'target', side: event.side, piece: event.piece, left: event.left, ball: event.ball, pos: event.pos, tick: this.sim.tick });
      else if (event.type === 'collapse') { this.settleTicks = 10 * TICK_RATE; this.broadcast({ t: 'collapse', side: event.side, piece: event.piece }); }
      else if (event.type === 'coneDown') {
        const winner = (1 - event.side) as Side;
        if (!this.over) this.earnShot(winner);
      } else this.finish((1 - event.side) as Side, 'tower');
    }
    if (!this.over) for (const side of [0, 1] as const) this.advance(side);
    if (this.settleTicks > 0) {
      this.settleTicks--;
      if (this.sim.tick % 30 === 0) this.checkWalls();
    }
    if (this.sim.tick % TICKS_PER_SNAPSHOT === 0) {
      const data = encodeSnapshot(this.sim.tick, this.sim.angles, this.sim.changedBodies());
      for (const p of this.players) p.seat.sendBinary(data);
    }
  }

  private checkWalls() {
    const walls: [number, number] = [this.sim.wallStrength(0), this.sim.wallStrength(1)];
    const open = [...this.sim.openTargets(0), ...this.sim.openTargets(1)];
    if (walls.join() === this.walls.join() && open.join() === this.open.join()) return;
    this.walls = walls;
    this.open = open;
    this.broadcast({ t: 'walls', walls, open });
  }

  private advance(side: Side) {
    const p = this.players[side];
    const isCpu = !p.seat.settings;
    if (isCpu && p.phase === 'aim' && this.cpuTurn && p.timer !== null) this.turnCpuTurret(side, p.timer);
    if (p.timer === null || --p.timer > 0) return;
    p.timer = null;
    if (isCpu && p.phase === 'question') {
      this.cpuAim(side);
    } else if (isCpu && p.phase === 'aim') {
      this.fire(side, this.cpuTurn!.to);
    } else this.next(side);
  }

  private ask(side: Side) {
    const p = this.players[side];
    if (!p.held) p.tries = 0;
    p.question = p.held ?? p.picker.next();
    p.held = null;
    p.questionId++;
    this.setPhase(side, 'question');
    p.seat.send({ t: 'question', q: toView(p.question, p.questionId) });
  }

  private turnCpuTurret(side: Side, left: number) {
    const { from, to, total } = this.cpuTurn!;
    // Finish turning a little early so the shot does not look rushed.
    const k = Math.min(1, (1 - left / total) * 1.25);
    const s = k * k * (3 - 2 * k);
    if (left % 5 === 0) this.aim(side, from + (to - from) * s);
  }

  dispose() { this.sim.dispose(); }
}

/** The end-of-game review has no room for big pictures, so put them into words, or into a line of small ones. */
function describe(q: Question): string {
  const v = q.visual;
  // Without a picture of its own, a puzzle is about its answers.
  if (!v) return q.choices?.[0]?.startsWith('#') ? `${q.prompt} ${q.choices.join(' ')}` : q.prompt;
  if (v.type === 'rect') return `${q.prompt} (${v.w} m by ${v.h} m)`;
  if (v.type === 'fraction') return `${q.prompt} (${v.shaded} of ${v.parts} parts)`;
  if (v.type === 'tiles') return `${q.prompt} ${v.tiles.map(t => t ?? '?').join(' ')}`;
  if (v.type === 'scales') return `${q.prompt} ${v.scales[0]!.join(' = ')}`;
  if (v.type === 'sums') return `${q.prompt} ${v.sums.join(', ')}`;
  if (v.type === 'machine') return `${q.prompt} (${v.pairs.map(p => p.join(' → ')).join(', ')})`;
  return q.prompt;
}
