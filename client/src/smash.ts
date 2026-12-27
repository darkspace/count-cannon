import * as THREE from 'three';
import { BALL_RADIUS, BALL_SPEED, SHAFT_RADIUS, TABLE_HEIGHT, TABLE_RADIUS, TICK_RATE } from '../../shared/constants.ts';
import { PIECES, TARGET_RADIUS } from '../../shared/castle.ts';
import { castleX, toFrame } from '../../shared/spin.ts';
import type { Vec3 } from '../../shared/ballistics.ts';
import type { Castles, TrailPoint } from './castles.ts';
import type { Effects } from './effects.ts';

interface Part { mesh: THREE.Object3D; v: THREE.Vector3; spin: THREE.Vector3; rest: boolean; size: number }

const THICK = 0.32;
const between = (a: number, b: number) => a + Math.random() * (b - a);

/** A slice of the painted disc, facing +x. The paint carries on from slice to slice. */
function slice(from: number, to: number, r0: number, r1: number): { geo: THREE.BufferGeometry; at: THREE.Vector3 } {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, r1, from, to, false);
  if (r0 > 0) shape.absarc(0, 0, r0, to, from, true); else shape.lineTo(0, 0);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: THICK, bevelEnabled: false, curveSegments: 5 });
  const pos = geo.attributes.position!, uv = geo.attributes.uv!;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / (2 * TARGET_RADIUS) + 0.5, pos.getY(i) / (2 * TARGET_RADIUS) + 0.5);
  geo.translate(0, 0, -THICK / 2).rotateY(Math.PI / 2);
  geo.computeBoundingBox();
  const at = geo.boundingBox!.getCenter(new THREE.Vector3());
  geo.translate(-at.x, -at.y, -at.z);
  return { geo, at };
}

const slices = (() => {
  const out: ReturnType<typeof slice>[] = [], ring = (n: number, r0: number, r1: number, turn: number) => {
    for (let i = 0; i < n; i++) out.push(slice(turn + (i / n) * Math.PI * 2, turn + ((i + 1) / n) * Math.PI * 2, r0, r1));
  };
  ring(3, 0, TARGET_RADIUS * 0.42, 0.4);
  ring(8, TARGET_RADIUS * 0.42, TARGET_RADIUS, 0.1);
  return out;
})();
const splinter = new THREE.BoxGeometry(0.1, 0.62, 0.08), ball = new THREE.SphereGeometry(1, 20, 14), hoop = new THREE.TorusGeometry(1, 0.07, 8, 40).rotateY(Math.PI / 2);

/**
 * A target bursting apart, in the target's own space: +x points out of the castle, towards the wall.
 * It is only for show, so it runs here rather than in the battle, at whatever speed it is told to.
 */
class Burst {
  readonly root = new THREE.Group();
  private parts: Part[] = [];
  private flash = new THREE.Mesh(ball, new THREE.MeshBasicMaterial({ color: 0xfff0a8, transparent: true, depthWrite: false }));
  private ring = new THREE.Mesh(hoop, new THREE.MeshBasicMaterial({ color: 0xffd23c, transparent: true, depthWrite: false }));
  private age = 0;

  constructor(private readonly height: number, face: THREE.Material, wood: THREE.Material) {
    const add = (geo: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], at: THREE.Vector3, size: number, high: boolean) => {
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.copy(at);
      mesh.castShadow = true;
      this.root.add(mesh);
      // Some fly high enough to be seen over the wall, and the rest scatter round the yard.
      const v = new THREE.Vector3(between(-1, 3.5), high ? between(10, 14) : between(1.5, 6.5), at.z * between(3, 7) + between(-1.5, 1.5));
      this.parts.push({ mesh, v, spin: new THREE.Vector3(between(-9, 9), between(-6, 6), between(-9, 9)), rest: false, size });
    };
    slices.forEach(({ geo, at }, i) => add(geo, [face, wood], at, 0.2, i % 2 === 0));
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * TARGET_RADIUS;
      add(splinter, wood, new THREE.Vector3(0, Math.sin(a) * r, Math.cos(a) * r), 0.08, i % 3 === 0);
    }
    this.root.add(this.flash, this.ring);
    this.update(0);
  }

  /** Returns false once it is over. */
  update(dt: number): boolean {
    this.age += dt;
    const glow = Math.max(0, 1 - this.age / 0.16), wave = Math.min(1, this.age / 0.35), floor = -this.height;
    this.flash.visible = glow > 0; this.flash.scale.setScalar(0.5 + this.age * 9); this.flash.material.opacity = glow;
    this.ring.visible = wave < 1; this.ring.scale.setScalar(0.6 + wave * 2.6); this.ring.material.opacity = 1 - wave;
    const left = Math.min(1, (3.6 - this.age) / 0.6);
    for (const p of this.parts) {
      if (left < 1) p.mesh.scale.setScalar(Math.max(0.001, left));
      if (p.rest) continue;
      const at = p.mesh.position;
      p.v.y -= 9.81 * dt;
      at.addScaledVector(p.v, dt);
      p.mesh.rotation.x += p.spin.x * dt; p.mesh.rotation.y += p.spin.y * dt; p.mesh.rotation.z += p.spin.z * dt;
      // Bounce off the tower, which stands 2.4 m behind the target.
      const dx = at.x + 2.4, d = Math.hypot(dx, at.z), clear = SHAFT_RADIUS + 0.2;
      if (d < clear && d > 0) {
        const nx = dx / d, nz = at.z / d, into = p.v.x * nx + p.v.z * nz;
        at.x += nx * (clear - d); at.z += nz * (clear - d);
        if (into < 0) { p.v.x -= 1.5 * into * nx; p.v.z -= 1.5 * into * nz; }
      }
      const ground = (d < TABLE_RADIUS ? floor : floor - TABLE_HEIGHT) + p.size;
      if (at.y < ground && p.v.y < 0) {
        at.y = ground;
        p.v.set(p.v.x * 0.55, -p.v.y * 0.35, p.v.z * 0.55);
        p.spin.multiplyScalar(0.5);
        if (p.v.y < 0.8) p.rest = true;
      }
    }
    return this.age < 3.6;
  }

  dispose() {
    this.root.removeFromParent();
    this.flash.material.dispose(); this.ring.material.dispose();
  }
}

interface Replay {
  piece: number; ball: number; last: boolean;
  /** Seconds on the battle's clock: now showing, and when the ball struck. */
  t: number; struck: number;
  /** The ball's path in the castle's turning frame. The real one keeps growing as the replay runs. */
  path: TrailPoint[]; strike: Vec3;
  stage: THREE.Group; target: THREE.Object3D; ball3d: THREE.Mesh; ballShown: boolean; burst: Burst | null;
  wait: number;
  /** Speed of the first part, as a share of real time. */
  pace: number;
}

const APPROACH = 5.4;       // how far from the target the ball starts, in metres
const BEFORE = 0.85;        // how long it takes to get there on screen, however fast it really flew
const SLOW_AFTER = 0.3;
const RUN_ON = 0.55;        // how long after the strike it stops, in battle seconds

/** Smashes targets, and replays your own hits in slow motion from inside the castle. */
export class Smashes {
  readonly camera = new THREE.PerspectiveCamera(52, 1.4, 0.1, 300);
  private live = new Set<Burst>();
  private replay: Replay | null = null;

  constructor(private readonly castles: Castles, private readonly effects: Effects) {}

  get replaying() { return !!this.replay && this.replay.wait <= 0; }

  clear() {
    for (const b of this.live) b.dispose();
    this.live.clear();
    this.endReplay();
  }

  smash(piece: number) {
    const burst = this.burst(piece);
    this.place(burst.root, piece);
    this.live.add(burst);
  }

  /** Shows the hit again. Call this before the target is taken away. */
  show(hit: { piece: number; ball: number; pos: Vec3; tick: number; left: number }) {
    this.endReplay();
    const { castles } = this, side = PIECES[hit.piece]!.side, struck = hit.tick / TICK_RATE;
    const stage = new THREE.Group(), target = castles.targetModel(hit.piece);
    this.place(stage, hit.piece);
    stage.visible = false;
    stage.add(target);
    const ball3d = new THREE.Mesh(ball, castles.ballMaterial(hit.ball));
    ball3d.scale.setScalar(BALL_RADIUS);
    ball3d.castShadow = true;
    castles.tables[side].add(ball3d);
    ball3d.visible = false;
    const path = castles.trail(hit.ball), strike = toFrame(side, hit.pos, castles.angleAt(side, struck)), before = path.findLast(s => s.t < struck - 0.02);
    const speed = before ? Math.hypot(strike.x - before.p.x, strike.y - before.p.y, strike.z - before.p.z) / (struck - before.t) : BALL_SPEED;
    const lead = Math.min(0.3, APPROACH / Math.max(1, speed));
    this.replay = { piece: hit.piece, ball: hit.ball, last: hit.left === 0, t: struck - lead, struck, path, strike, pace: lead / BEFORE, stage, target, ball3d, ballShown: false, burst: null, wait: 0.15 };
    this.placeCamera(stage);
  }

  /** Picks the spot between the wall and the tower with the fewest blocks in the way. */
  private placeCamera(stage: THREE.Group) {
    const { piece } = this.replay!, { side } = PIECES[piece]!, look = new THREE.Vector3(0.2, 0.25, 0);
    let best = Infinity;
    for (const [x, y, z] of [[2, 1.5, 4], [2, 1.5, -4], [1.7, 3.6, 3.2], [1.7, 3.6, -3.2], [1, 6, 2.5], [1, 6, -2.5]] as const) {
      const from = new THREE.Vector3(x, y, z).applyEuler(stage.rotation).add(stage.position), to = look.clone().applyEuler(stage.rotation).add(stage.position);
      const blocked = this.castles.blocksBetween(side, from, to);
      if (blocked >= best) continue;
      best = blocked;
      this.camera.position.copy(from);
      // A camera hung on the turntable turns with the castle, so the walls hold still behind the smash.
      this.castles.tables[side].add(this.camera);
      this.castles.tables[side].updateWorldMatrix(true, false);
      this.camera.lookAt(this.castles.tables[side].localToWorld(to));
    }
  }

  private burst(piece: number) {
    const { face, wood } = this.castles.targetPaint;
    return new Burst(PIECES[piece]!.y, face, wood);
  }

  private place(o: THREE.Object3D, piece: number) {
    const p = PIECES[piece]!;
    o.position.set(p.x - castleX(p.side), p.y, p.z);
    o.rotation.y = p.rotY;
    this.castles.tables[p.side].add(o);
  }

  private endReplay() {
    const r = this.replay;
    if (!r) return;
    r.burst?.dispose();
    r.stage.removeFromParent();
    r.ball3d.removeFromParent();
    this.camera.removeFromParent();
    this.replay = null;
  }

  update(dt: number) {
    for (const b of this.live) if (!b.update(dt)) { b.dispose(); this.live.delete(b); }
    const r = this.replay;
    if (!r) return;
    if (r.wait > 0) { r.wait -= dt; return; }
    const step = dt * (r.t < r.struck ? r.pace : SLOW_AFTER);
    r.t += step;
    if (r.t > r.struck + RUN_ON) { this.endReplay(); return; }
    if (r.t >= r.struck) {
      if (!r.burst) { r.burst = this.burst(r.piece); r.stage.add(r.burst.root); r.target.visible = false; }
      r.burst.update(step);
    }
    this.moveBall(r);
  }

  /** The snapshots are 50 ms apart, so the exact place of the strike is added between them. */
  private moveBall(r: Replay) {
    const after = r.t >= r.struck, { side } = PIECES[r.piece]!;
    let a: TrailPoint | undefined = after ? { t: r.struck, p: r.strike } : undefined, b: TrailPoint | undefined = after ? undefined : { t: r.struck, p: r.strike };
    for (const s of r.path) {
      if (s.t <= r.t && (!a || s.t > a.t)) a = s;
      if (s.t > r.t && (!b || s.t < b.t)) b = s;
    }
    r.ballShown = !!a;
    if (!a) return;
    const k = b ? (r.t - a.t) / (b.t - a.t) : 0, to = b ?? a;
    r.ball3d.position.set(a.p.x + (to.p.x - a.p.x) * k - castleX(side), a.p.y + (to.p.y - a.p.y) * k, a.p.z + (to.p.z - a.p.z) * k);
  }

  /** Draws the scene as it was at the hit: without the live ball, dust and pieces, and with the tower still up. */
  staged(draw: () => void) {
    const r = this.replay;
    if (!r) return;
    const { side } = PIECES[r.piece]!, live = [...this.live].map(b => b.root);
    const restore = this.castles.stage(side, r.t, r.last);
    for (const o of live) o.visible = false;
    this.effects.visible = false;
    r.stage.visible = true;
    r.ball3d.visible = r.ballShown;
    draw();
    r.stage.visible = false;
    r.ball3d.visible = false;
    this.effects.visible = true;
    for (const o of live) o.visible = true;
    restore();
  }
}
