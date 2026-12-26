/** Plays shots at a castle and reports how it holds up. Usage: tsx test/simulate.ts <stable|wall|duel> [seed] [sigma] [json tuning] */
import { Simulation, TUNING, initPhysics } from '../server/physics.ts';
import { solveAim } from '../shared/ballistics.ts';
import { CASTLE_X, TICK_RATE } from '../shared/constants.ts';
import { PIECES } from '../shared/castle.ts';
import { aimAt, faceOn } from '../shared/spin.ts';

const [mode = 'duel', seedArg = '1', sigmaArg = '0.5', tuning = '{}'] = process.argv.slice(2);
Object.assign(TUNING, JSON.parse(tuning));
let seed = Number(seedArg);
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
await initPhysics();
const sim = new Simulation();
let worst = 0, total = 0, steps = 0;
let toppled = false;
const run = (seconds: number) => {
  for (let i = 0; i < seconds * TICK_RATE && !toppled; i++) {
    const t = performance.now();
    const events = sim.step();
    const ms = performance.now() - t;
    worst = Math.max(worst, ms); total += ms; steps++;
    for (const e of events) if (e.type === 'toppled') toppled = true;
  }
};
const drift = () => Math.max(...sim.pieces.filter(p => p.alive).map(p => {
  const q = p.body.translation(); return Math.hypot(q.x - p.spec.x, q.y - p.spec.y, q.z - p.spec.z);
}));
const shoot = (y: number, z: number, x = CASTLE_X - 6) => {
  const aim = solveAim(0, sim.pivot(0), { x, y, z });
  if (aim) sim.fire(0, aim);
};
const down = () => sim.pieces.filter(p => p.spec.side === 1 && p.downAt !== null).length;
const perf = () => `step avg ${(total / steps).toFixed(2)}ms worst ${worst.toFixed(1)}ms`;

if (mode === 'stable') {
  run(20);
  console.log(`stable: drift ${drift().toFixed(3)}m toppled=${toppled} awake=${sim.pieces.filter(p => !p.body.isSleeping()).length} ${perf()}`);
} else if (mode === 'wall') {
  run(1);
  const rows: string[] = [];
  for (let i = 1; i <= 8; i++) { shoot(3.2, 0); run(7); rows.push(`#${i} down=${down()} shift=${drift().toFixed(2)} wall=${sim.wallStrength(1).toFixed(2)}`); }
  console.log(`wall: ${rows.join(' | ')} ${perf()}`);
} else {
  // Turns one target at a time to face the shooter, as a sensible player would.
  let shots = 0, firstOpen = 0;
  const s = Number(sigmaArg) / 50, targets: string[] = [];
  while (!toppled && shots < 60) {
    const target = PIECES[sim.targetsLeft(1)[0]!]!;
    sim.turnCastle(1, faceOn(target));
    run(4);
    const facing = aimAt(target, sim.pivot(0), sim.angles[1])!;
    if (!firstOpen && sim.openTargets(1).length) firstOpen = shots;
    const left = sim.targetsLeft(1).length;
    shots++;
    sim.fire(0, { yaw: facing.aim.yaw + gauss() * s, pitch: facing.aim.pitch + gauss() * s });
    run(8);
    if (sim.targetsLeft(1).length < left) targets.push(String(shots));
  }
  console.log(`duel seed ${seedArg} sigma ${sigmaArg}: first target showing after ${firstOpen} shots, targets hit on shots ${targets.join(', ')}, ${toppled ? 'won' : 'NOT WON'} in ${(sim.tick / TICK_RATE / 60).toFixed(1)} min ${perf()}`);
}
