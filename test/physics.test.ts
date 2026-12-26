import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { Simulation, initPhysics } from '../server/physics.ts';
import { solveAim, trajectoryPoint, aimDirection, muzzle } from '../shared/ballistics.ts';
import { BALL_SPEED, CASTLE_X, POWER_SPEED, TICK_RATE, type Side } from '../shared/constants.ts';
import { FIRST_BALL_ID, PIECES, SHAFT_ID, TARGET_IDS, wallBefore } from '../shared/castle.ts';
import { aimAt, castleX, faceOn, toFrame, toWorld } from '../shared/spin.ts';
import { landing } from '../shared/landing.ts';
import { terrainHeight } from '../shared/terrain.ts';
import { decodeSnapshot, encodeSnapshot } from '../shared/protocol.ts';

beforeAll(() => initPhysics());
const run = (sim: Simulation, seconds: number) => {
  const events = [];
  for (let i = 0; i < seconds * TICK_RATE; i++) events.push(...sim.step());
  return events;
};
/** Turns a target to face the shooter, or `off` radians past, then fires at it. */
const shootTarget = (sim: Simulation, shooter: Side, id: number, power = false, off = 0) => {
  const enemy = (1 - shooter) as Side, target = PIECES[id]!;
  sim.turnCastle(enemy, faceOn(target) + off);
  run(sim, 4);
  const shot = aimAt(target, sim.pivot(shooter), sim.angles[enemy], power ? POWER_SPEED : undefined)!;
  expect(shot.off).toBeCloseTo(Math.abs(off), 2);
  sim.fire(shooter, shot.aim, power);
  return run(sim, 5);
};
const shiftOf = (sim: Simulation, id: number) => {
  const { spec, body } = sim.pieces[id]!, p = body.translation();
  return Math.hypot(p.x - spec.x, p.y - spec.y, p.z - spec.z);
};

/** A castle with its walls gone, so only the tower and its targets are left. */
const bare = (side: Side) => {
  const sim = new Simulation();
  for (const p of sim.pieces) if (p.spec.side === side && !p.body.isFixed()) p.body.setTranslation({ x: 0, y: -90, z: 0 }, true);
  run(sim, 1);
  expect(sim.wallStrength(side)).toBe(0);
  return sim;
};

describe('castle', () => {
  it('stands still when nobody shoots', () => {
    const sim = new Simulation();
    run(sim, 6);
    expect(Math.max(...PIECES.map(p => shiftOf(sim, p.id)))).toBeLessThan(0.1);
    expect(sim.pieces.every(p => p.body.isFixed() || p.body.isSleeping())).toBe(true);
    expect(sim.wallStrength(0)).toBe(1);
  });

  it('shifts a wall on the first hit, then gives way after a few more', () => {
    const sim = new Simulation();
    run(sim, 1);
    const shot = () => {
      sim.fire(0, solveAim(0, sim.pivot(0), { x: CASTLE_X - 6, y: 3.2, z: 0 })!);
      return run(sim, 6);
    };
    expect(shot().some(e => e.type === 'hit')).toBe(true);
    expect(sim.wallStrength(1)).toBeGreaterThan(0.9);
    expect(Math.max(...PIECES.filter(p => p.guard && p.side === 1).map(p => shiftOf(sim, p.id)))).toBeGreaterThan(0.08);
    expect(sim.targetsLeft(1)).toHaveLength(4);
    // Once there is a hole, balls fly through it to the target behind.
    for (let i = 0; i < 6 && sim.targetsLeft(1).length === 4; i++) shot();
    expect(sim.wallStrength(1)).toBeLessThan(1);
    expect(sim.targetsLeft(1)).toHaveLength(3);
  });

  for (const side of [0, 1] as Side[]) {
    it(`falls when all four targets are hit, and not before (side ${side})`, () => {
      const enemy = (1 - side) as Side, sim = bare(enemy);
      expect(sim.openTargets(enemy)).toEqual(TARGET_IDS[enemy]);
      TARGET_IDS[enemy].forEach((id, i) => {
        const events = shootTarget(sim, side, id);
        expect(events.filter(e => e.type === 'target')).toMatchObject([{ type: 'target', side: enemy, piece: id, left: 3 - i }]);
        expect(events.some(e => e.type === 'toppled' && e.side === enemy)).toBe(i === 3);
      });
    });

    it(`hides its targets until the walls are broken (side ${side})`, () => {
      const sim = new Simulation(), enemy = (1 - side) as Side, id = TARGET_IDS[enemy][2]!;
      run(sim, 1);
      expect(sim.openTargets(enemy)).toEqual([]);
      let shots = 0, hit = false;
      while (!hit && shots < 15) { shots++; hit = shootTarget(sim, side, id).some(e => e.type === 'target'); }
      expect(hit).toBe(true);
      expect(shots).toBeGreaterThanOrEqual(2);
    });
  }

  it('drops the wall in front of a target that was hit, and leaves the corner towers standing', () => {
    for (const [side, n] of [[0, 0], [0, 1], [1, 2], [1, 3]] as const) {
      const sim = new Simulation(), target = PIECES[TARGET_IDS[side][n]!]!, wall = wallBefore(target), ids = new Set(wall.map(p => p.id));
      run(sim, 1);
      expect(wall.length).toBeGreaterThan(20);
      sim['downTarget'](target, FIRST_BALL_ID, target);
      run(sim, 2.5);
      expect(wall.every(p => sim.pieces[p.id]!.alive && shiftOf(sim, p.id) < 0.1)).toBe(true);
      const events = run(sim, 11);
      expect(events.filter(e => e.type === 'collapse')).toEqual([{ type: 'collapse', side, piece: target.id }]);
      expect(wall.some(p => sim.pieces[p.id]!.alive)).toBe(false);
      for (const p of PIECES) if (!ids.has(p.id) && p.id !== target.id) expect(shiftOf(sim, p.id)).toBeLessThan(0.1);
      expect(sim.targetsLeft(side)).toHaveLength(3);
      sim.dispose();
    }
  });

  it('counts hits on the front of a target only, within 50 degrees either side', () => {
    const id = TARGET_IDS[1][1]!;
    // Turned either way, with both kinds of ball.
    for (const [degrees, sign, power, counts] of [
      [35, 1, false, true], [35, -1, false, true], [44, 1, true, true], [44, -1, true, true],
      [58, 1, false, false], [58, -1, false, false], [58, 1, true, false], [58, -1, true, false], [75, 1, false, false], [75, -1, false, false],
    ] as const) {
      const sim = bare(1);
      let struck = false, down = false;
      for (const e of shootTarget(sim, 0, id, power, sign * degrees * Math.PI / 180)) { struck ||= e.type === 'hit' && e.piece.id === id; down ||= e.type === 'target' && e.piece === id; }
      expect([degrees, sign, power, struck, down]).toEqual([degrees, sign, power, true, counts]);
      sim.dispose();
    }
  });

  it('stays where it is until it is turned, and then the tower stays put', () => {
    const p = { x: castleX(1) + 6, y: 1, z: 2 }, quarter = toWorld(1, p, Math.PI / 2);
    expect(quarter.x).toBeCloseTo(castleX(1) + 2);
    expect(quarter.z).toBeCloseTo(-6);
    expect(toFrame(1, quarter, Math.PI / 2).x).toBeCloseTo(p.x);
    const sim = new Simulation();
    sim.changedBodies();
    run(sim, 2);
    expect(sim.angles).toEqual([0, 0]);
    sim.turnCastle(1, 2.5);
    run(sim, 5);
    expect(sim.angles).toEqual([0, 2.5]);
    expect(sim.changedBodies(true).find(b => b.id === SHAFT_ID[1])).toMatchObject({ px: castleX(1), qw: expect.closeTo(0) });
    expect(sim.changedBodies().length).toBeLessThan(PIECES.length / 2); // Turning alone is not sent.
    expect(sim.wallStrength(1)).toBe(1);
  });

  it('does not bend the path of a ball that is flying or rolling when it turns', () => {
    const roll = (yaw: number, turning: boolean) => {
      const sim = new Simulation(), { id } = sim.fire(0, { yaw, pitch: 0.1 });
      const path = [0, 1, 2, 3].map(i => { if (turning) sim.turnCastle(1, i % 2 ? 0 : 1.5); run(sim, 0.7); return sim.changedBodies(true).find(b => b.id === id)!; });
      sim.dispose();
      return path;
    };
    // Bounces on rough ground magnify the tiniest difference, so look at the average of many shots after that.
    const shift = { x: 0, z: 0 }, shots = 24;
    for (let k = 0; k < shots; k++) {
      const yaw = (k % 2 ? 1 : -1) * (0.42 + k * 0.01), still = roll(yaw, false), turned = roll(yaw, true);
      for (const i of [0, 1]) expect(Math.hypot(still[i]!.px - turned[i]!.px, still[i]!.py - turned[i]!.py, still[i]!.pz - turned[i]!.pz)).toBeLessThan(0.05);
      shift.x += (turned[3]!.px - still[3]!.px) / shots;
      shift.z += ((turned[3]!.pz - still[3]!.pz) * Math.sign(yaw)) / shots;
    }
    expect(Math.hypot(shift.x, shift.z)).toBeLessThan(0.4);
  });

  it('has a shaft that shrugs off direct hits', () => {
    const sim = new Simulation();
    run(sim, 1);
    for (let i = 0; i < 6; i++) {
      sim.fire(0, solveAim(0, sim.pivot(0), { x: CASTLE_X - 1.3, y: 8, z: 0 })!);
      expect(run(sim, 5).some(e => e.type === 'toppled')).toBe(false);
    }
    expect(sim.targetsLeft(1)).toHaveLength(4); // Balls that drop off the tower do not count.
  });
});

describe('power shots', () => {
  it('cannot reach a target through a whole wall in one go', () => {
    for (const quarter of [0, 1]) for (const off of [-0.15, 0, 0.05, 0.15]) for (const y of [0.2, 0.5, 1.6, 2.5, 3]) {
      const sim = new Simulation();
      sim.angles[1] = quarter * Math.PI / 2 + off;
      sim.holdCastle(1);
      sim.fire(0, { yaw: 0, pitch: solveAim(0, sim.pivot(0), { x: CASTLE_X - 6.6, y, z: 0 }, POWER_SPEED)!.pitch }, true);
      expect([quarter, off, y, run(sim, 3).some(e => e.type === 'target')]).toEqual([quarter, off, y, false]);
      sim.dispose();
    }
  }, 40_000);

  it('do far more damage to a wall than plain shots', () => {
    const fallen = (power: boolean) => {
      let total = 0;
      for (const y of [2, 2.6, 3.2, 3.8, 4.4]) {
        const sim = new Simulation();
        run(sim, 1);
        sim.fire(0, solveAim(0, sim.pivot(0), { x: CASTLE_X - 6, y, z: 0 }, power ? POWER_SPEED : undefined)!, power);
        run(sim, 4);
        total += sim.pieces.filter(p => p.spec.side === 1 && p.downAt !== null).length;
        sim.dispose();
      }
      return total;
    };
    expect(fallen(true)).toBeGreaterThan(fallen(false) * 1.5);
  });

  it('cannot topple the tower while targets remain', () => {
    for (const y of [8, 9.5, 10.5]) {
      const sim = new Simulation();
      run(sim, 1);
      for (let i = 0; i < 4; i++) {
        sim.fire(0, solveAim(0, sim.pivot(0), { x: CASTLE_X - 1.3, y, z: 0 }, POWER_SPEED)!, true);
        const events = run(sim, 5);
        expect(events.some(e => e.type === 'hit' && e.piece.kind === 'shaft')).toBe(true);
        expect(events.some(e => e.type === 'toppled')).toBe(false);
      }
    }
  });

  it('hit a target too', () => {
    const sim = bare(1);
    expect(shootTarget(sim, 0, TARGET_IDS[1][1]!, true).filter(e => e.type === 'target')).toHaveLength(1);
  });
});

describe('shared geometry', () => {
  it('the landing circle matches real hits, however the castle is turned', () => {
    let checked = 0;
    for (const [side, y, z, power] of [[0, 1.5, 0, false], [0, 3, 2, false], [1, 2, -3, false], [1, 5, 6, false], [0, 7, -6, true], [0, 8, 0, false], [1, 1, 9, true]] as const) {
      const sim = new Simulation(), enemy = (1 - side) as Side, speed = power ? POWER_SPEED : undefined;
      sim.turnCastle(enemy, checked * 0.9);
      run(sim, 5);
      const aim = solveAim(side, sim.pivot(side), { x: castleX(enemy) - 5 * Math.sign(castleX(enemy)), y, z }, speed)!;
      const dir = aimDirection(side, aim), from = muzzle(sim.pivot(side), dir);
      const posed = sim.pieces.filter(p => p.spec.side === enemy).map(p => ({ piece: p.spec, p: p.body.translation(), q: p.body.rotation() }));
      sim.fire(side, aim, power);
      let hit;
      while (!hit) hit = sim.step().find(e => e.type === 'hit' || e.type === 'land');
      const spot = landing(enemy, posed, sim.angles[enemy], from, dir, speed)!;
      expect(spot.ground).toBe(hit.type === 'land');
      expect(Math.hypot(spot.at.x - hit.pos.x, spot.at.y - hit.pos.y, spot.at.z - hit.pos.z)).toBeLessThan(0.5 + (speed ?? BALL_SPEED) / TICK_RATE); // Hits are timed to the nearest step.
      checked++;
      sim.dispose();
    }
  });

  it('plain and power shots can be tilted to hit the same spot', () => {
    const posed = PIECES.filter(p => p.side === 1).map(p => ({ piece: p, p, q: { x: 0, y: Math.sin(p.rotY / 2), z: 0, w: Math.cos(p.rotY / 2) } }));
    const pivot = new Simulation().pivot(0), hit = (pitch: number, speed: number) => { const dir = aimDirection(0, { yaw: 0, pitch }); return landing(1, posed, 0, muzzle(pivot, dir), dir, speed)!; };
    for (const pitch of [0, 0.02, 0.04, 0.06, 0.08, 0.15, 0.2]) {
      const at = hit(pitch, BALL_SPEED).at, power = solveAim(0, pivot, at, POWER_SPEED)!, same = hit(power.pitch, POWER_SPEED).at;
      expect(Math.hypot(same.x - at.x, same.y - at.y), `pitch ${pitch}`).toBeLessThan(0.3);
      expect(solveAim(0, pivot, at, BALL_SPEED)!.pitch).toBeCloseTo(pitch, 2); // and back again
    }
  });

  it('the aiming guide matches the flight of a real ball', () => {
    const sim = new Simulation();
    const aim = { yaw: 0.2, pitch: 0.1 };
    const dir = aimDirection(1, aim), from = muzzle(sim.pivot(1), dir);
    const { id } = sim.fire(1, aim);
    run(sim, 1);
    const p = sim.changedBodies(true).find(b => b.id === id)!, q = trajectoryPoint(from, dir, 1);
    expect(Math.hypot(p.px - q.x, p.py - q.y, p.pz - q.z)).toBeLessThan(0.2);
  });

  it('the collision ground matches the drawn landscape', () => {
    const sim = new Simulation();
    sim.turnCastle(1, 1.1);
    run(sim, 3);
    // Rays go in the turning frame of side 1's castle, and must still find the ground of the world.
    for (const [x, z] of [[0.3, 0.4], [0.7, 40.3], [60.3, -30.2], [-70.3, 20.1], [26.3, 13.2]] as const) {
      const hit = sim.world.castRay(new RAPIER.Ray(toFrame(1, { x, y: 50, z }, sim.angles[1]), { x: 0, y: -1, z: 0 }), 100, true, undefined, (1 << 16) << 1 | (64 << 1));
      expect(50 - hit!.timeOfImpact).toBeCloseTo(terrainHeight(x, z), 0);
    }
  });

  it('snapshots survive the round trip', () => {
    const s = { id: 1003, px: -26.123, py: 10.5, pz: 3.25, qx: 0, qy: 1, qz: 0, qw: 0 };
    const bytes = encodeSnapshot(77, [0.5, -1.25], [s]);
    const { tick, angles, bodies } = decodeSnapshot(bytes.buffer as ArrayBuffer);
    expect(tick).toBe(77);
    expect(angles).toEqual([0.5, -1.25]);
    expect(bodies[0]!.id).toBe(1003);
    expect(bodies[0]!.px).toBeCloseTo(s.px, 2);
    expect(bodies[0]!.qy).toBeCloseTo(1, 4);
  });
});
