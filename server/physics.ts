import RAPIER from '@dimforge/rapier3d-compat';
import {
  BALL_LIFETIME, BALL_RADIUS, BALL_SPEED, DECK_RADIUS, DECK_THICKNESS, GRAVITY, PIVOT_ABOVE_SHAFT_BOTTOM,
  POWER_SPEED, SHAFT_HEIGHT, SHAFT_RADIUS, TABLE_HEIGHT, TABLE_RADIUS, TICK_RATE, TURN_RATE, clamp, type Side,
} from '../shared/constants.ts';
import { aimDirection, clampAim, facing, muzzle, trajectoryPoint, type Aim, type Vec3 } from '../shared/ballistics.ts';
import { BASE_HEIGHT, FIRST_BALL_ID, PIECES, PLINTH_ID, SHAFT_ID, TARGET_CONE, TARGET_IDS, outward, wallBefore, type Piece } from '../shared/castle.ts';
import { aimAt, castleX, faceOn, nearestTurn, toFrame, toWorld } from '../shared/spin.ts';
import { TERRAIN_SIZE, WATER_LEVEL, terrainHeight } from '../shared/terrain.ts';
import type { BodyState } from '../shared/protocol.ts';

let ready: Promise<void> | undefined;
export const initPhysics = () => (ready ??= RAPIER.init());

/**
 * These numbers set how the castle feels. A ball carries enough momentum to shove a block a
 * hand's width, but stone friction and the weight above stop it before it falls out.
 */
export const TUNING = {
  ballMass: 900,
  /** Speed alone just punches a neat hole, so power balls are heavier too. */
  powerBallMass: 1350,
  /** A power ball spends itself on the first piece it strikes, and goes no faster than this afterwards. Otherwise one shot flies through a whole wall and on to the target. */
  powerBallSpent: 5,
  /** The lighter the stone, the fewer hits a wall takes: 500 needs half as many as 1000. */
  stoneDensity: 500,
  shaftMass: 32000,
  stoneFriction: 0.75,
  stoneRestitution: 0.02,
  /** Seconds from a target being hit to the wall in front of it coming down. */
  collapseAfter: 3,
};

/** Fallen pieces crumble away once they have lain still, so rubble cannot shield a target for ever. */
const CRUMBLE_AFTER = 4;
const CRUMBLE_AT_MOST = 9;

/**
 * A ball must strike a target at least this fast for it to count, and not after bouncing off the tower.
 * Otherwise balls would drop from the tower onto targets whose walls are still standing.
 */
const TARGET_SPEED = 4;

/**
 * Both castles share one physics world, each in its own turning frame, so that standing walls are at
 * rest there and can sleep. A ball lives in the frame of the castle it is fired at. Collision groups keep
 * the frames apart: the terrain exists twice, turning backwards under each castle.
 */
const PIECE = 1, BALL = 4, TABLE = 16, TERRAIN = 64;
/** A collapsing wall passes through everything else in the castle, so it cannot bring the corner towers down with it. */
const FALLING = 256;
/** How long a wall trembles before it falls, in ticks. */
const TREMBLE = 0.4 * TICK_RATE;
const groups = (side: Side, member: number, filter: number) => ((member << side) << 16) | (filter << side);

interface PieceState { spec: Piece; body: RAPIER.RigidBody; downAt: number | null; alive: boolean; loose: boolean }
/** The exact path of a ball that has touched nothing yet, in world coordinates. */
interface Flight { from: Vec3; dir: Vec3; speed: number }
interface BallState { id: number; side: Side; body: RAPIER.RigidBody; born: number; touched: Set<number>; landed: boolean; power: boolean; velocity: Vec3; flight: Flight | null }

export type SimEvent =
  | { type: 'hit'; ball: number; ballSide: Side; piece: Piece; pos: Vec3; speed: number }
  | { type: 'land'; pos: Vec3; water: boolean }
  | { type: 'gone'; ids: number[] }
  | { type: 'target'; side: Side; piece: number; left: number; ball: number; pos: Vec3 }
  /** The wall in front of a target that was hit begins to tremble, and is about to fall. */
  | { type: 'collapse'; side: Side; piece: number }
  | { type: 'toppled'; side: Side }
  /** A flagged cone came off `side`'s castle. */
  | { type: 'coneDown'; side: Side };

function terrainHeights(cells: number): Float32Array {
  const n = cells + 1;
  const heights = new Float32Array(n * n);
  for (let col = 0; col < n; col++) for (let row = 0; row < n; row++) {
    const x = (col / cells - 0.5) * TERRAIN_SIZE;
    const z = (row / cells - 0.5) * TERRAIN_SIZE;
    heights[col * n + row] = terrainHeight(x, z);
  }
  return heights;
}
const TERRAIN_CELLS = 120;
let cachedHeights: Float32Array | undefined;

export class Simulation {
  readonly world: RAPIER.World;
  readonly pieces: PieceState[] = [];
  readonly balls = new Map<number, BallState>();
  tick = 0;
  /** How far each castle has been turned. */
  readonly angles: [number, number] = [0, 0];
  private wanted: [number, number] = [0, 0];
  /** How fast each is turning now, in radians a second. */
  private rates: [number, number] = [0, 0];
  private events: SimEvent[] = [];
  private queue = new RAPIER.EventQueue(true);
  private pieceByCollider = new Map<number, PieceState>();
  private ballByCollider = new Map<number, BallState>();
  private nextBall = FIRST_BALL_ID;
  private toppled = [false, false];
  private doomed: { target: Piece; at: number }[] = [];
  private lastSent = new Map<number, BodyState>();
  private terrain: RAPIER.RigidBody[] = [];
  private ballShape = new RAPIER.Ball(BALL_RADIUS);

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
    this.world.timestep = 1 / TICK_RATE;
    this.world.numSolverIterations = 6;
    this.buildGround();
    for (const spec of PIECES) this.addPiece(spec);
  }

  private buildGround() {
    cachedHeights ??= terrainHeights(TERRAIN_CELLS);
    for (const side of [0, 1] as const) {
      const x = castleX(side);
      const table = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, -TABLE_HEIGHT / 2, 0));
      this.world.createCollider(RAPIER.ColliderDesc.cylinder(TABLE_HEIGHT / 2, TABLE_RADIUS).setFriction(0.9)
        .setCollisionGroups(groups(side, TABLE, PIECE | BALL | FALLING)), table);
      const terrain = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 0, 0));
      this.world.createCollider(
        RAPIER.ColliderDesc.heightfield(TERRAIN_CELLS, TERRAIN_CELLS, cachedHeights, { x: TERRAIN_SIZE, y: 1, z: TERRAIN_SIZE })
          .setTranslation(-x, 0, 0).setFriction(0.9).setCollisionGroups(groups(side, TERRAIN, PIECE | BALL | FALLING)), terrain);
      this.terrain.push(terrain);
    }
  }

  private addPiece(spec: Piece) {
    const half = spec.rotY / 2;
    const fixed = spec.kind === 'shaft' || spec.kind === 'plinth' || spec.kind === 'target';
    const body = this.world.createRigidBody(
      (fixed ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic())
        .setTranslation(spec.x, spec.y, spec.z)
        .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) })
        .setAngularDamping(0.4));
    const state: PieceState = { spec, body, downAt: null, alive: true, loose: false };
    const attach = (desc: RAPIER.ColliderDesc, density: number) => {
      const c = this.world.createCollider(
        desc.setDensity(density).setFriction(TUNING.stoneFriction).setRestitution(TUNING.stoneRestitution)
          .setCollisionGroups(groups(spec.side, PIECE, PIECE | BALL | TABLE)), body);
      this.pieceByCollider.set(c.handle, state);
    };
    if (spec.kind === 'shaft') {
      // One iron-banded piece: shaft, gun deck and a stand-in for the turret and its gunner.
      const parts: [RAPIER.ColliderDesc, number][] = [
        [RAPIER.ColliderDesc.cylinder(SHAFT_HEIGHT / 2, SHAFT_RADIUS), Math.PI * SHAFT_RADIUS ** 2 * SHAFT_HEIGHT],
        [RAPIER.ColliderDesc.cylinder(DECK_THICKNESS / 2, DECK_RADIUS).setTranslation(0, (SHAFT_HEIGHT + DECK_THICKNESS) / 2, 0),
          Math.PI * DECK_RADIUS ** 2 * DECK_THICKNESS],
        [RAPIER.ColliderDesc.cylinder(0.8, 0.8).setTranslation(0, SHAFT_HEIGHT / 2 + DECK_THICKNESS + 0.8, 0), Math.PI * 0.64 * 1.6],
      ];
      const volume = parts.reduce((s, [, v]) => s + v, 0);
      for (const [desc] of parts) attach(desc, TUNING.shaftMass / volume);
    } else if (spec.kind === 'roof') {
      attach(RAPIER.ColliderDesc.cone(spec.hy, spec.hx), TUNING.stoneDensity * 0.4);
    } else if (spec.kind === 'plinth') {
      attach(RAPIER.ColliderDesc.cylinder(spec.hy, spec.hx), TUNING.stoneDensity);
    } else {
      attach(RAPIER.ColliderDesc.cuboid(spec.hx, spec.hy, spec.hz), TUNING.stoneDensity);
    }
    this.pieces.push(state);
  }

  /** Where the turret pivots. The tower stands on the axis of the turntable, so this stays put until it falls. */
  pivot(side: Side): Vec3 {
    return { x: castleX(side), y: BASE_HEIGHT + PIVOT_ABOVE_SHAFT_BOTTOM, z: 0 };
  }

  /** Starts turning a castle towards an angle, the shorter way round. */
  turnCastle(side: Side, angle: number) { this.wanted[side] = nearestTurn(this.angles[side], angle); }
  /** Stops a castle where it is. */
  holdCastle(side: Side) { this.wanted[side] = this.angles[side]; }

  fire(side: Side, wanted: Aim, power = false): { id: number; pos: Vec3; vel: Vec3 } {
    const dir = aimDirection(side, clampAim(wanted));
    const pos = muzzle(this.pivot(side), dir);
    const speed = power ? POWER_SPEED : BALL_SPEED;
    const vel = { x: dir.x * speed, y: dir.y * speed, z: dir.z * speed };
    const enemy = (1 - side) as Side, start = toFrame(enemy, pos, this.angles[enemy]);
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(start.x, start.y, start.z).setGravityScale(0).setCcdEnabled(true).setAngularDamping(0.8));
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.ball(BALL_RADIUS).setMass(power ? TUNING.powerBallMass : TUNING.ballMass).setFriction(0.5).setRestitution(0.1)
        .setCollisionGroups(groups(enemy, BALL, PIECE | BALL | TABLE | TERRAIN | FALLING))
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), body);
    const id = this.nextBall++;
    const ball: BallState = { id, side, body, born: this.tick, touched: new Set(), landed: false, power, velocity: vel, flight: { from: pos, dir, speed } };
    this.balls.set(id, ball);
    this.ballByCollider.set(collider.handle, ball);
    return { id, pos, vel };
  }

  step(): SimEvent[] {
    this.events = [];
    // Slow down over the last few degrees, so a castle settles instead of stopping dead.
    const next = this.angles.map((a, s) => {
      const left = this.wanted[s]! - a, most = TURN_RATE / TICK_RATE;
      return Math.abs(left) < 1e-4 ? this.wanted[s]! : a + clamp(left * 0.12, -most, most);
    }) as [number, number];
    for (const b of this.balls.values()) this.steerBall(b, next);
    for (const side of [0, 1] as const) {
      const half = -next[side] / 2;
      this.rates[side] = (next[side] - this.angles[side]) * TICK_RATE;
      this.terrain[side]!.setNextKinematicRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
    }
    this.world.step(this.queue);
    this.tick++;
    this.angles[0] = next[0]; this.angles[1] = next[1];
    this.queue.drainCollisionEvents((h1, h2, started) => {
      if (!started) return;
      this.onBallContact(h1, h2);
      this.onBallContact(h2, h1);
    });
    // Bodies cannot be removed while the events are being read, so targets are taken down here.
    for (const e of [...this.events]) {
      if (e.type !== 'hit' || e.piece.kind !== 'target' || e.speed < TARGET_SPEED) continue;
      const ball = this.balls.get(e.ball)!;
      if (!ball.touched.has(SHAFT_ID[e.piece.side]) && fromTheFront(e.piece, ball.velocity)) this.downTarget(e.piece, e.ball, e.pos);
    }
    this.collapseWalls();
    this.updateBalls();
    if (this.tick % 6 === 0) this.updatePieces();
    return this.events;
  }

  /** Sets a ball's velocity for the coming step, as seen from the turning castle it is in. */
  private steerBall(ball: BallState, next: readonly [number, number]) {
    const { body, flight } = ball, enemy = (1 - ball.side) as Side;
    if (flight) {
      const at = (tick: number, angle: number) => toFrame(enemy, trajectoryPoint(flight.from, flight.dir, (tick - ball.born) / TICK_RATE, flight.speed), angle);
      const a = at(this.tick, this.angles[enemy]), b = at(this.tick + 1, next[enemy]);
      body.setLinvel({ x: (b.x - a.x) * TICK_RATE, y: (b.y - a.y) * TICK_RATE, z: (b.z - a.z) * TICK_RATE }, true);
    } else {
      // After a bounce the castle may turn under it. Work out its last step in the world, and carry on from there.
      const now = this.angles[enemy], w = (next[enemy] - now) * TICK_RATE, was = this.rates[enemy];
      if (w || was) {
        const v = body.linvel(), p = body.translation(), roll = body.angvel(), dt = 1 / TICK_RATE;
        const from = toWorld(enemy, { x: p.x - v.x * dt, y: 0, z: p.z - v.z * dt }, now - was * dt), here = toWorld(enemy, p, now);
        const to = toFrame(enemy, { x: 2 * here.x - from.x, y: 0, z: 2 * here.z - from.z }, next[enemy]);
        body.setLinvel({ x: (to.x - p.x) * TICK_RATE, y: v.y, z: (to.z - p.z) * TICK_RATE }, true);
        body.setAngvel({ x: roll.x - w * roll.z * dt, y: roll.y - (w - was), z: roll.z + w * roll.x * dt }, true);
      }
    }
    if (ball.power && ball.touched.size) {
      const v = body.linvel(), k = TUNING.powerBallSpent / Math.hypot(v.x, v.y, v.z);
      if (k < 1) body.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
    }
    ball.velocity = body.linvel();
  }

  private downTarget(target: Piece, ball: number, pos: Vec3) {
    const { side } = target, state = this.pieces[target.id]!;
    if (!state.alive) return;
    this.removePiece(state);
    const left = this.targetsLeft(side).length;
    this.events.push({ type: 'target', side, piece: target.id, left, ball, pos }, { type: 'gone', ids: [target.id] });
    this.doomed.push({ target, at: this.tick + Math.round(TUNING.collapseAfter * TICK_RATE) });
    if (left === 0) this.dropTower(side);
  }

  /** Walls whose target has gone tremble for a moment, then fall outwards and crumble. */
  private collapseWalls() {
    this.doomed = this.doomed.filter(({ target, at }) => {
      const wait = at - this.tick;
      if (wait > TREMBLE) return true;
      if (wait === TREMBLE) this.events.push({ type: 'collapse', side: target.side, piece: target.id });
      if (wait > 0 && wait % 4) return true;
      const out = outward(target), sway = wait % 8 ? 0.12 : -0.12;
      for (const { id } of wallBefore(target)) {
        const piece = this.pieces[id]!, { body } = piece;
        if (!piece.alive || piece.downAt !== null) continue; // Rubble is already on its way out.
        const y = body.translation().y;
        if (wait > 0) { body.setLinvel({ x: out.x * sway * y, y: 0, z: out.z * sway * y }, true); continue; }
        // The whole wall swings over from its foot; the bottom row is pushed out too, so none is left standing.
        const swing = 0.9, speed = 1 + swing * y;
        body.setLinvel({ x: out.x * speed, y: 0, z: out.z * speed }, true);
        body.setAngvel({ x: out.z * swing, y: 0, z: -out.x * swing }, true);
        piece.loose = true;
        body.collider(0).setCollisionGroups(groups(target.side, FALLING, FALLING | BALL | TABLE | TERRAIN));
        // Spread the crumbling out over a second and a half.
        piece.downAt = this.tick + Math.round(((id * 7) % 13) / 13 * 1.5 * TICK_RATE);
      }
      return wait > 0;
    });
  }

  /** With its last target gone, the plinth gives way and the tower tips over, away from the enemy. */
  private dropTower(side: Side) {
    const plinth = this.pieces[PLINTH_ID[side]]!, { spec, body } = this.pieces[SHAFT_ID[side]]!;
    this.removePiece(plinth);
    this.events.push({ type: 'gone', ids: [plinth.spec.id] });
    // It has been standing still in the world, which means turning backwards in the castle's frame.
    const angle = this.angles[side], half = (spec.rotY - angle) / 2;
    body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    const push = -facing(side) * 0.9; // The axis is z, at right angles to the line between the castles.
    body.setAngvel({ x: push * Math.sin(angle), y: -this.rates[side], z: -push * Math.cos(angle) }, true);
  }

  private onBallContact(ballHandle: number, otherHandle: number) {
    const ball = this.ballByCollider.get(ballHandle);
    if (!ball || this.ballByCollider.has(otherHandle)) return;
    if (ball.flight) { ball.flight = null; ball.body.setGravityScale(1, true); }
    const enemy = (1 - ball.side) as Side, pos = toWorld(enemy, ball.body.translation(), this.angles[enemy]);
    const piece = this.pieceByCollider.get(otherHandle);
    if (!piece) {
      if (!ball.landed && ball.touched.size === 0) this.events.push({ type: 'land', pos, water: false });
      ball.landed = true;
      return;
    }
    if (ball.touched.has(piece.spec.id)) return;
    ball.touched.add(piece.spec.id);
    const speed = Math.hypot(ball.velocity.x, ball.velocity.y, ball.velocity.z);
    if (speed > 3) this.events.push({ type: 'hit', ball: ball.id, ballSide: ball.side, piece: piece.spec, pos, speed });
  }

  private updateBalls() {
    for (const ball of this.balls.values()) {
      const enemy = (1 - ball.side) as Side, p = toWorld(enemy, ball.body.translation(), this.angles[enemy]);
      const inWater = p.y < WATER_LEVEL;
      const expired = this.tick - ball.born > BALL_LIFETIME * TICK_RATE;
      if (inWater) this.events.push({ type: 'land', pos: p, water: true });
      if (!inWater && !expired && Math.abs(p.x) < 125 && Math.abs(p.z) < 125) continue;
      this.ballByCollider.delete(ball.body.collider(0).handle);
      this.world.removeRigidBody(ball.body);
      this.balls.delete(ball.id);
      this.lastSent.delete(ball.id);
      this.events.push({ type: 'gone', ids: [ball.id] });
    }
  }

  private updatePieces() {
    const gone: number[] = [];
    for (const piece of this.pieces) {
      if (!piece.alive || (piece.body.isSleeping() && piece.downAt === null)) continue;
      const { spec, body } = piece;
      if (body.isFixed()) continue;
      const p = body.translation();
      const upY = upVector(body.rotation()).y;
      if (spec.kind === 'shaft') {
        if (!this.toppled[spec.side] && (upY < Math.cos(0.6) || p.y < spec.y - 0.8)) {
          this.toppled[spec.side] = true;
          this.events.push({ type: 'toppled', side: spec.side });
        }
        continue;
      }
      if (piece.downAt === null && (p.y < spec.y - 0.6 || upY < 0.6)) {
        piece.downAt = this.tick;
        if (spec.kind === 'roof') this.events.push({ type: 'coneDown', side: spec.side });
      }
      if (!piece.loose && (piece.downAt !== null || Math.hypot(p.x - castleX(spec.side), p.z) > TABLE_RADIUS - 1)) {
        piece.loose = true;
        body.collider(0).setCollisionGroups(groups(spec.side, PIECE, PIECE | BALL | TABLE | TERRAIN));
      }
      if (piece.downAt === null) continue;
      const seconds = (this.tick - piece.downAt) / TICK_RATE;
      const v = body.linvel();
      const still = body.isSleeping() || Math.hypot(v.x, v.y, v.z) < 0.4;
      if ((seconds > CRUMBLE_AFTER && still) || seconds > CRUMBLE_AT_MOST || p.y < WATER_LEVEL - 1) {
        gone.push(spec.id);
        this.removePiece(piece);
      }
    }
    if (gone.length) this.events.push({ type: 'gone', ids: gone });
  }

  private removePiece(piece: PieceState) {
    piece.alive = false;
    for (let i = 0; i < piece.body.numColliders(); i++) this.pieceByCollider.delete(piece.body.collider(i).handle);
    this.world.removeRigidBody(piece.body);
    this.lastSent.delete(piece.spec.id);
  }

  /** How much still stands of the walls in front of the targets. */
  wallStrength(side: Side): number {
    let total = 0, standing = 0;
    for (const { spec, alive, downAt } of this.pieces) {
      if (!spec.guard || spec.side !== side) continue;
      total++;
      if (alive && downAt === null) standing++;
    }
    return standing / total;
  }

  /** Ids of the targets still up. */
  targetsLeft(side: Side): number[] {
    return TARGET_IDS[side].filter(id => this.pieces[id]!.alive);
  }

  /** How many blocks still stand in the wall in front of a target. */
  wallLeft(id: number): number {
    return wallBefore(PIECES[id]!).filter(p => { const w = this.pieces[p.id]!; return w.alive && w.downAt === null; }).length;
  }

  /** Targets with a clear line of fire once they are turned to face the enemy. */
  openTargets(side: Side): number[] {
    const pivot = this.pivot((1 - side) as Side);
    return this.targetsLeft(side).filter(id => {
      const { spec } = this.pieces[id]!, angle = faceOn(spec);
      return [0, 0.5, -0.4].some(dy => {
        const shot = aimAt({ side, x: spec.x, y: spec.y + dy, z: spec.z }, pivot, angle);
        return !!shot && this.firstHit(side, shot.aim, angle)?.id === id;
      });
    });
  }

  /** Sweeps a ball fired at `side`'s castle, standing at `angle`, along its flight path and reports the first piece it would meet. */
  firstHit(side: Side, aim: Aim, angle: number, speed = BALL_SPEED): Piece | undefined {
    const shooter = (1 - side) as Side;
    const dir = aimDirection(shooter, aim);
    const from = muzzle(this.pivot(shooter), dir);
    const at = (t: number) => toFrame(side, trajectoryPoint(from, dir, t, speed), angle);
    const rot = { x: 0, y: 0, z: 0, w: 1 };
    const scale = BALL_SPEED / speed, step = 0.05 * scale;
    // Nothing of the enemy's stands in the first stretch of flight.
    for (let t = 1.1 * scale; t < 2.2 * scale; t += step) {
      const a = at(t), b = at(t + step);
      const hit = this.world.castShape(a, rot, { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, this.ballShape, 0, 1, true,
        undefined, undefined, undefined, undefined, c => this.pieceByCollider.has(c.handle));
      if (hit) return this.pieceByCollider.get(hit.collider.handle)!.spec;
    }
    return undefined;
  }

  /** Bodies that moved since they were last reported; everything when `full`. */
  changedBodies(full = false): BodyState[] {
    const out: BodyState[] = [];
    const visit = (id: number, body: RAPIER.RigidBody, turning?: Side) => {
      const last = this.lastSent.get(id);
      if (!full && last && turning === undefined && body.isSleeping() && last.px === body.translation().x) return;
      let p: Vec3 = body.translation(), q = body.rotation();
      if (turning !== undefined) { p = toWorld(turning, p, this.angles[turning]); q = turnY(q, this.angles[turning]); }
      const s: BodyState = { id, px: p.x, py: p.y, pz: p.z, qx: q.x, qy: q.y, qz: q.z, qw: q.w };
      if (!full && last &&
        Math.abs(last.px - s.px) + Math.abs(last.py - s.py) + Math.abs(last.pz - s.pz) < 0.004 &&
        Math.abs(last.qx - s.qx) + Math.abs(last.qy - s.qy) + Math.abs(last.qz - s.qz) + Math.abs(last.qw - s.qw) < 0.002) return;
      if (!full) this.lastSent.set(id, s);
      out.push(s);
    };
    for (const { spec, body, alive } of this.pieces) {
      if (!alive) continue;
      // A standing tower does not turn with its castle, so only a falling one needs converting.
      if (spec.kind === 'shaft' && !body.isFixed()) visit(spec.id, body, spec.side); else visit(spec.id, body);
    }
    for (const ball of this.balls.values()) visit(ball.id, ball.body, (1 - ball.side) as Side);
    return out;
  }

  removedPieces(): number[] {
    return this.pieces.filter(p => !p.alive).map(p => p.spec.id);
  }

  dispose() {
    this.queue.free();
    this.world.free();
  }
}

/**
 * Whether a ball moving at `v`, in the castle's frame, is coming at the face of a target rather than its
 * side or back. Seen from above: how steeply the ball drops makes no difference.
 */
function fromTheFront(target: Piece, v: Vec3): boolean {
  const out = outward(target);
  return -(v.x * out.x + v.z * out.z) >= Math.hypot(v.x, v.z) * Math.cos(TARGET_CONE);
}

/** Adds a turn about the vertical axis to a rotation. */
function turnY(q: { x: number; y: number; z: number; w: number }, angle: number) {
  const s = Math.sin(angle / 2), c = Math.cos(angle / 2);
  return { x: c * q.x + s * q.z, y: c * q.y + s * q.w, z: c * q.z - s * q.x, w: c * q.w - s * q.y };
}

function upVector(q: { x: number; y: number; z: number; w: number }): Vec3 {
  return { x: 2 * (q.x * q.y - q.w * q.z), y: 1 - 2 * (q.x * q.x + q.z * q.z), z: 2 * (q.y * q.z + q.w * q.x) };
}
