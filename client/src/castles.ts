import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { BALL_RADIUS, DECK_RADIUS, DECK_THICKNESS, PIVOT_ABOVE_SHAFT_BOTTOM, SHAFT_HEIGHT, SHAFT_RADIUS, TABLE_HEIGHT, TABLE_RADIUS, TICK_RATE, type Side } from '../../shared/constants.ts';
import { FIRST_BALL_ID, PIECES, PLINTH_ID, SHAFT_ID, TARGET_CONE, TARGET_IDS, type Piece } from '../../shared/castle.ts';
import { castleX, toFrame, turn, turnedAway } from '../../shared/spin.ts';
import { landing, type Posed } from '../../shared/landing.ts';
import type { Vec3 } from '../../shared/ballistics.ts';
import type { BodyState } from '../../shared/protocol.ts';
import { bullseyeTexture, seeded, stoneTextures } from './textures.ts';
import { pulse } from './sight.ts';

export const TEAM = [0x2f6fde, 0xe2452f] as const;
const STONE = [new THREE.Color(0xc9d2dc), new THREE.Color(0xf0d6ab)] as const;
/** Bodies are drawn this far in the past, so there is always a newer snapshot to blend towards. */
export const RENDER_DELAY = 0.1;

interface Sample { t: number; p: THREE.Vector3; q: THREE.Quaternion }
/** How many seconds of movement to remember, for replays. */
const MEMORY = 3;
/** On the menu the castles turn by themselves, once in this many seconds. */
const MENU_TURN = 30;
/** Which way the wind blows the flags: mostly across the valley, so both players see them side on. */
const WIND = new THREE.Vector3(0.35, 0, 1).normalize();

class Track {
  samples: Sample[] = [];
  private past: Sample[] = [];
  readonly p = new THREE.Vector3();
  readonly q = new THREE.Quaternion();
  fallSpeed = 0;
  constructor(readonly id: number) {}

  push(s: Sample, previousSnapshot: number) {
    const last = this.samples.at(-1);
    // Resting bodies are left out of snapshots, so hold the old pose until just before this one.
    if (last && last.t < previousSnapshot) this.samples.push({ t: previousSnapshot, p: last.p, q: last.q });
    this.samples.push(s);
    if (this.past.at(-1) !== last && last) this.past.push(last);
    if (this.samples.length > 1 && this.samples.at(-2) !== last) this.past.push(this.samples.at(-2)!);
    this.past.push(s);
    while (this.past.length > 1 && this.past[1]!.t < s.t - MEMORY) this.past.shift();
  }

  /** Moves back to an earlier pose. Returns false if it has not moved since. */
  rewind(t: number): boolean {
    if (!this.past.length || this.past.at(-1)!.t <= t) return false;
    const next = this.past.findIndex(s => s.t > t), b = this.past[next]!, a = this.past[next - 1] ?? b, k = a === b ? 0 : (t - a.t) / (b.t - a.t);
    this.p.lerpVectors(a.p, b.p, k);
    this.q.slerpQuaternions(a.q, b.q, k);
    return true;
  }

  /** Moves to the pose at time t. Returns false once there is nothing newer to show. */
  sample(t: number): boolean {
    while (this.samples.length > 1 && this.samples[1]!.t <= t) this.samples.shift();
    const [a, b] = this.samples;
    if (!a) return false;
    if (!b || t <= a.t) { this.p.copy(a.p); this.q.copy(a.q); return !!b; }
    const k = (t - a.t) / (b.t - a.t);
    this.p.lerpVectors(a.p, b.p, k);
    this.q.slerpQuaternions(a.q, b.q, k);
    return true;
  }
}

/** Where a ball was, in the turning frame of the castle it was fired at. */
export interface TrailPoint { t: number; p: Vec3 }

interface Slot { mesh: THREE.InstancedMesh; index: number; base: THREE.Color; damage: number }

export interface Turret {
  root: THREE.Group; pitch: THREE.Group; barrel: THREE.Group;
  hero: THREE.Group; arms: THREE.Object3D[]; robotParts: THREE.Object3D[]; knightParts: THREE.Object3D[];
  /** How far the barrel should tilt, and how far it is drawn tilting. */
  aim: number; shown: number; recoil: number; cheer: number;
  /** Whether a power ball is loaded, and how brightly the barrel glows for it, from 0 to 1. */
  loaded: boolean; glow: number; metal: THREE.MeshStandardMaterial;
}

/** Draws both castles, the turrets and the cannonballs, following the server's physics. */
export class Castles {
  readonly turrets: [Turret, Turret];
  /** Fires when something heavy that was falling stops: position, fall speed, rough size. */
  onThud: (at: Vec3, speed: number, size: number) => void = () => {};
  /** Targets with a clear line of fire. They get a glowing ring while they face the enemy. */
  open = new Set<number>();

  /** Everything that turns with a castle hangs from one of these. */
  readonly tables: [THREE.Group, THREE.Group];
  readonly targetPaint = { wood: new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.8 }), face: new THREE.MeshStandardMaterial({ map: bullseyeTexture(), roughness: 0.6 }) };
  private trails = new Map<number, TrailPoint[]>();
  /** How far each castle is turned, as drawn now. */
  angles: [number, number] = [0, 0];
  private turns: { t: number; angles: [number, number] }[] = [];
  private targets = new Map<number, { root: THREE.Group; halo: THREE.Mesh }>();
  private plinths: THREE.Mesh[] = [];
  private tracks = new Map<number, Track>();
  private active = new Set<number>();
  private slots = new Map<number, Slot>();
  private flags = new Map<number, THREE.Mesh>();
  private balls = new Map<number, THREE.Mesh>();
  private ballGeo = new THREE.SphereGeometry(BALL_RADIUS, 20, 14);
  private ballMat = new THREE.MeshStandardMaterial({ color: 0x2b2e36, metalness: 0.75, roughness: 0.38 });
  private hotMat = new THREE.MeshStandardMaterial({ color: 0x3a1a0c, emissive: 0xff5a12, emissiveIntensity: 1.5, roughness: 0.6 });
  /** Power shots, with where each last left a puff of flame. */
  private hot = new Map<number, THREE.Vector3 | null>();
  /** Fires as a power shot moves along. */
  onTrail: (at: Vec3) => void = () => {};
  private stone: THREE.MeshStandardMaterial;
  private lastTick = 0;
  private clock: number | null = null; // server seconds minus local seconds
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.stone = new THREE.MeshStandardMaterial({ ...stoneTextures(), roughness: 0.95, normalScale: new THREE.Vector2(0.8, 0.8) });
    this.tables = [this.buildTable(0), this.buildTable(1)];
    this.buildPieces();
    for (const side of [0, 1] as const) this.buildTargets(side);
    this.turrets = [this.buildTurret(0), this.buildTurret(1)];
    this.reset();
  }

  // --- Construction ---

  private buildPieces() {
    const groups = new Map<string, Piece[]>();
    for (const p of PIECES) {
      if (p.kind === 'shaft' || p.kind === 'plinth' || p.kind === 'target') continue;
      const key = [p.side, p.kind === 'roof', p.hx.toFixed(3), p.hy.toFixed(3), p.hz.toFixed(3)].join();
      groups.set(key, [...(groups.get(key) ?? []), p]);
    }
    const r = seeded(77);
    for (const pieces of groups.values()) {
      const p0 = pieces[0]!, roof = p0.kind === 'roof';
      const mesh = new THREE.InstancedMesh(roof ? roofGeometry(p0) : blockGeometry(p0), roof ? new THREE.MeshStandardMaterial({ roughness: 0.75, flatShading: true }) : this.stone, pieces.length);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      pieces.forEach((p, index) => {
        const base = roof ? new THREE.Color(TEAM[p.side]) : STONE[p.side].clone().multiplyScalar(0.84 + r() * 0.26).offsetHSL((r() - 0.5) * 0.02, 0, 0);
        if (p.kind === 'cap' || p.kind === 'merlon') base.multiplyScalar(1.08);
        this.slots.set(p.id, { mesh, index, base, damage: 0 });
        if (roof) this.addFlag(p);
      });
      this.tables[p0.side].add(mesh);
    }
  }

  private addFlag(p: Piece) {
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.8, 8, 1).translate(0.75, 0, 0), new THREE.MeshStandardMaterial({ color: p.side ? 0xffd95e : 0xffffff, side: THREE.DoubleSide, roughness: 0.9, transparent: true, forceSinglePass: true }));
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2, 6), new THREE.MeshStandardMaterial({ color: 0x6f4b2e, transparent: true }));
    const holder = new THREE.Mesh();
    pole.position.y = p.hy + 0.8; flag.position.y = p.hy + 1.35;
    holder.add(pole, flag);
    holder.traverse(o => { o.castShadow = true; });
    this.flags.set(p.id, holder);
    this.tables[p.side].add(holder);
  }

  /** The round base. Studs and painted blocks round the rim make the turning easy to see. */
  private buildTable(side: Side): THREE.Group {
    const table = new THREE.Group();
    table.position.x = castleX(side);
    const add = (geo: THREE.BufferGeometry, material: THREE.Material, y: number, parent: THREE.Object3D) => {
      const m = new THREE.Mesh(geo, material);
      m.position.y = y;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };
    const top = this.stone.clone();
    top.color.copy(STONE[side]).multiplyScalar(0.72);
    const disc = new THREE.CylinderGeometry(TABLE_RADIUS, TABLE_RADIUS, TABLE_HEIGHT, 96), pos = disc.attributes.position!, normal = disc.attributes.normal!, uv = disc.attributes.uv!;
    for (let i = 0; i < pos.count; i++) if (Math.abs(normal.getY(i)) > 0.5) uv.setXY(i, pos.getX(i) * 0.3, pos.getZ(i) * 0.3); else uv.setXY(i, uv.getX(i) * 24, uv.getY(i) * 0.3);
    add(disc, top, -TABLE_HEIGHT / 2, table);
    const paint = new THREE.MeshStandardMaterial({ color: TEAM[side], roughness: 0.7 }), brass = new THREE.MeshStandardMaterial({ color: 0xe0ab3c, metalness: 0.75, roughness: 0.35 });
    add(new THREE.RingGeometry(TABLE_RADIUS - 0.75, TABLE_RADIUS - 0.35, 96).rotateX(-Math.PI / 2), paint, 0.015, table);
    const m = new THREE.Matrix4(), around = (count: number, geo: THREE.BufferGeometry, material: THREE.Material, r: number, y: number) => {
      const mesh = new THREE.InstancedMesh(geo, material, count);
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2;
        mesh.setMatrixAt(i, m.makeRotationY(a).setPosition(Math.cos(a) * r, y, -Math.sin(a) * r));
      }
      mesh.castShadow = true;
      table.add(mesh);
    };
    around(24, new RoundedBoxGeometry(0.3, 0.42, 1.5, 2, 0.06), paint, TABLE_RADIUS + 0.02, -TABLE_HEIGHT / 2);
    around(24, new THREE.SphereGeometry(0.16, 10, 8).rotateY(Math.PI / 24).translate(0, 0, 1.58), brass, TABLE_RADIUS, -TABLE_HEIGHT / 2);
    // The track it runs on stays put.
    const track = add(new THREE.CylinderGeometry(TABLE_RADIUS + 0.45, TABLE_RADIUS + 0.7, 0.26, 96), new THREE.MeshStandardMaterial({ color: 0x3f434d, metalness: 0.5, roughness: 0.5 }), -TABLE_HEIGHT + 0.12, this.scene);
    track.position.x = table.position.x;
    this.scene.add(table);
    return table;
  }

  private buildTargets(side: Side) {
    const { wood, face } = this.targetPaint;
    for (const id of TARGET_IDS[side]) {
      const p = PIECES[id]!, root = new THREE.Group();
      const add = (geo: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
        const m = new THREE.Mesh(geo, material);
        m.position.set(x, y, z);
        m.castShadow = m.receiveShadow = true;
        root.add(m);
        return m;
      };
      add(new THREE.CylinderGeometry(p.hy, p.hy, p.hx * 2, 32).rotateZ(-Math.PI / 2), wood, 0, 0, 0);
      add(new THREE.CircleGeometry(p.hy * 0.97, 32).rotateY(Math.PI / 2), face, p.hx + 0.012, 0, 0);
      for (const z of [-0.5, 0.5]) add(new THREE.BoxGeometry(0.16, p.y, 0.16), wood, -0.2, -p.y / 2, z);
      const halo = add(new THREE.TorusGeometry(p.hy + 0.1, 0.09, 8, 36).rotateY(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd23c }), p.hx, 0, 0);
      halo.castShadow = false;
      root.position.set(p.x - castleX(side), p.y, p.z);
      root.rotation.y = p.rotY;
      this.tables[side].add(root);
      this.targets.set(id, { root, halo });
    }
    const p = PIECES[PLINTH_ID[side]]!, stone = this.stone.clone(), geo = new THREE.CylinderGeometry(p.hx, p.hx * 1.08, p.hy * 2, 28);
    stone.color.copy(STONE[side]).multiplyScalar(0.8);
    scaleUv(geo, 5, 1);
    const plinth = new THREE.Mesh(geo, stone);
    plinth.position.set(p.x, p.y, p.z);
    plinth.castShadow = plinth.receiveShadow = true;
    this.plinths[side] = plinth;
    this.scene.add(plinth);
  }

  private buildTurret(side: Side): Turret {
    const mat = (color: number, metalness = 0, roughness = 0.8) => new THREE.MeshStandardMaterial({ color, metalness, roughness });
    const team = mat(TEAM[side], 0.05, 0.6), iron = mat(0x3a3f4a, 0.8, 0.42), brass = mat(0xe0ab3c, 0.75, 0.32), wood = mat(0x8a5a33), skin = mat(0xf0bd93), steel = mat(0xc9d1da, 0.75, 0.3), dark = mat(0x20242c);
    const mesh = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, parent?: THREE.Object3D) => {
      const o = new THREE.Mesh(geo, m);
      o.position.set(x, y, z);
      o.castShadow = o.receiveShadow = true;
      parent?.add(o);
      return o;
    };
    // The root sits at the shaft's centre of mass, where the server reports it. +x faces the enemy.
    const root = new THREE.Group();
    const bottom = -SHAFT_HEIGHT / 2, top = SHAFT_HEIGHT / 2;
    const stone = this.stone.clone();
    stone.color.copy(STONE[side]);
    const shaftGeo = new THREE.CylinderGeometry(SHAFT_RADIUS * 0.96, SHAFT_RADIUS, SHAFT_HEIGHT, 28);
    scaleUv(shaftGeo, 5, 3.5);
    mesh(shaftGeo, stone, 0, 0, 0, root);
    for (const y of [bottom + 0.2, bottom + 2.1, bottom + 4, top - 0.2]) {
      mesh(new THREE.CylinderGeometry(SHAFT_RADIUS + 0.07, SHAFT_RADIUS + 0.07, 0.34, 28), iron, 0, y, 0, root);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        mesh(new THREE.SphereGeometry(0.07, 8, 6), brass, Math.cos(a) * (SHAFT_RADIUS + 0.09), y, Math.sin(a) * (SHAFT_RADIUS + 0.09), root);
      }
    }
    const deck = top + DECK_THICKNESS;
    mesh(new THREE.CylinderGeometry(DECK_RADIUS, SHAFT_RADIUS + 0.1, DECK_THICKNESS, 28), stone, 0, top + DECK_THICKNESS / 2, 0, root);
    mesh(new THREE.TorusGeometry(DECK_RADIUS, 0.11, 8, 36).rotateX(Math.PI / 2), team, 0, deck, 0, root);

    const pivotY = PIVOT_ABOVE_SHAFT_BOTTOM - SHAFT_HEIGHT / 2;
    const mount = new THREE.Group();
    mount.position.y = deck;
    root.add(mount);
    mesh(new THREE.CylinderGeometry(1.15, 1.25, 0.22, 24), wood, 0, 0.12, 0, mount);
    mesh(new THREE.TorusGeometry(1.2, 0.07, 8, 28).rotateX(Math.PI / 2), brass, 0, 0.22, 0, mount);
    for (const z of [-0.52, 0.52]) {
      mesh(new RoundedBoxGeometry(1.1, 0.95, 0.16, 2, 0.05), team, 0, 0.62, z, mount);
      mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 14).rotateX(Math.PI / 2), brass, 0, pivotY - deck, z * 1.2, mount);
    }
    const pitch = new THREE.Group();
    pitch.position.y = pivotY - deck;
    mount.add(pitch);
    const barrel = new THREE.Group(), metal = iron.clone();
    metal.emissive.set(0xff6a10);
    metal.emissiveIntensity = 0;
    pitch.add(barrel);
    const profile = [[0, -0.78], [0.2, -0.76], [0.2, -0.62], [0.42, -0.55], [0.47, -0.3], [0.44, 0.4], [0.36, 1.5], [0.34, 1.9], [0.46, 1.98], [0.5, 2.1], [0.46, 2.22], [0.36, 2.24], [0.33, 2.2], [0.33, 1.2]] as const;
    // Hottest at the back, where the ball sits, and fading towards the muzzle.
    const heat = new THREE.DataTexture(new Uint8Array(profile.flatMap(([, x]) => { const h = 255 * Math.max(0.06, Math.min(1, 1 - (x + 0.3) / 1.9)) ** 1.5; return [h, h, h, 255]; })), 1, profile.length);
    heat.magFilter = THREE.LinearFilter;
    heat.needsUpdate = true;
    metal.emissiveMap = heat;
    mesh(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 26).rotateZ(-Math.PI / 2), metal, 0, 0, 0, barrel);
    for (const [x, rad] of [[-0.25, 0.48], [0.75, 0.43], [1.45, 0.385]] as const) mesh(new THREE.TorusGeometry(rad, 0.05, 8, 26).rotateY(Math.PI / 2), brass, x, 0, 0, barrel);

    // The gunner: a knight for people, a robot for the computer.
    const hero = new THREE.Group();
    hero.position.set(-1.05, 0.22, 0.98);
    mount.add(hero);
    mesh(new THREE.CapsuleGeometry(0.34, 0.42, 6, 14), team, 0, 0.62, 0, hero);
    mesh(new THREE.TorusGeometry(0.35, 0.05, 8, 20).rotateX(Math.PI / 2), brass, 0, 0.5, 0, hero);
    for (const z of [-0.17, 0.17]) mesh(new THREE.CapsuleGeometry(0.12, 0.12, 4, 10), dark, 0, 0.12, z, hero);
    const arms = [-1, 1].map(s => {
      const arm = new THREE.Group();
      arm.position.set(0, 0.92, s * 0.38);
      mesh(new THREE.CapsuleGeometry(0.1, 0.36, 4, 10), team, 0, -0.2, 0, arm);
      mesh(new THREE.SphereGeometry(0.12, 12, 10), steel, 0, -0.44, 0, arm);
      hero.add(arm);
      return arm;
    });
    const knight = new THREE.Group(), robot = new THREE.Group();
    hero.add(knight, robot);
    mesh(new THREE.SphereGeometry(0.33, 20, 16), skin, 0, 1.32, 0, knight);
    mesh(new THREE.SphereGeometry(0.37, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52), steel, 0, 1.36, 0, knight);
    mesh(new THREE.TorusGeometry(0.37, 0.045, 8, 24).rotateX(Math.PI / 2), brass, 0, 1.35, 0, knight);
    for (const z of [-0.12, 0.12]) mesh(new THREE.SphereGeometry(0.05, 10, 8), dark, 0.3, 1.27, z, knight);
    for (let i = 0; i < 5; i++) mesh(new THREE.SphereGeometry(0.13 - i * 0.012, 10, 8), team, -0.05 - i * 0.11, 1.78 - i * i * 0.03, 0, knight);
    mesh(new RoundedBoxGeometry(0.62, 0.52, 0.66, 3, 0.1), steel, 0, 1.34, 0, robot);
    const lamp = new THREE.MeshStandardMaterial({ color: 0x9dfcff, emissive: 0x53e6ff, emissiveIntensity: 1.6 });
    for (const z of [-0.15, 0.15]) mesh(new THREE.SphereGeometry(0.085, 12, 10), lamp, 0.31, 1.38, z, robot);
    mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.34, 6), dark, 0, 1.74, 0, robot);
    mesh(new THREE.SphereGeometry(0.08, 10, 8), brass, 0, 1.94, 0, robot);
    robot.visible = false;

    this.scene.add(root);
    return { root, pitch, barrel, hero, arms, robotParts: [robot], knightParts: [knight], aim: 0.04, shown: 0.04, recoil: 0, cheer: 0, loaded: false, glow: 0, metal };
  }

  // --- State from the server ---

  reset() {
    this.tracks.clear();
    this.active.clear();
    this.lastTick = 0;
    this.clock = null;
    this.open.clear();
    this.turns = [];
    for (const { root } of this.targets.values()) root.visible = true;
    for (const plinth of this.plinths) plinth.visible = true;
    for (const b of this.balls.values()) this.scene.remove(b);
    this.balls.clear();
    this.hot.clear();
    this.trails.clear();
    for (const p of PIECES) {
      const t = new Track(p.id);
      t.p.set(p.x, p.y, p.z);
      t.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.rotY);
      t.samples = [{ t: -1, p: t.p.clone(), q: t.q.clone() }];
      this.tracks.set(p.id, t);
      const slot = this.slots.get(p.id);
      if (slot) { slot.damage = 0; this.tint(slot); }
      this.place(t);
    }
    for (const t of this.turrets ?? []) { t.recoil = 0; t.cheer = 0; t.loaded = false; t.glow = 0; }
  }

  /** How far a castle was turned at a time on the server's clock. */
  angleAt(side: Side, t: number): number {
    const i = this.turns.findLastIndex(s => s.t <= t), a = this.turns[Math.max(0, i)], b = this.turns[i + 1];
    if (!a) return 0;
    return b && b !== a ? a.angles[side] + (b.angles[side] - a.angles[side]) * ((t - a.t) / (b.t - a.t)) : a.angles[side];
  }

  snapshot(tick: number, angles: [number, number], bodies: BodyState[], now: number) {
    const t = tick / TICK_RATE;
    this.turns.push({ t, angles });
    if (this.turns[0]!.t < t - MEMORY - 1) this.turns.shift();
    const offset = t - now;
    this.clock = this.clock === null || Math.abs(offset - this.clock) > 0.4 ? offset : this.clock + (offset - this.clock) * 0.05;
    for (const b of bodies) {
      let track = this.tracks.get(b.id);
      if (!track) {
        if (b.id < FIRST_BALL_ID) continue;
        track = new Track(b.id);
        this.tracks.set(b.id, track);
      }
      track.push({ t, p: new THREE.Vector3(b.px, b.py, b.pz), q: new THREE.Quaternion(b.qx, b.qy, b.qz, b.qw).normalize() }, this.lastTick / TICK_RATE);
      this.active.add(b.id);
      if (b.id >= FIRST_BALL_ID) {
        // Close enough: a ball is always nearer the castle it is hitting than its own.
        const p = { x: b.px, y: b.py, z: b.pz }, side = b.px < 0 ? 0 : 1;
        this.trail(b.id).push({ t, p: toFrame(side, p, angles[side]) });
      }
    }
    this.lastTick = tick;
  }

  /** Removes pieces or balls and reports where they were. */
  remove(ids: number[]): { id: number; at: Vec3 }[] {
    const out = [];
    for (const id of ids) {
      const t = this.tracks.get(id);
      if (!t) continue;
      out.push({ id, at: this.worldOf(id, t.p) });
      this.tracks.delete(id);
      this.active.delete(id);
      this.hot.delete(id);
      this.trails.delete(id);
      const ball = this.balls.get(id);
      if (ball) { this.scene.remove(ball); this.balls.delete(id); }
      const slot = this.slots.get(id);
      if (slot) { slot.mesh.setMatrixAt(slot.index, new THREE.Matrix4().makeScale(0, 0, 0)); slot.mesh.instanceMatrix.needsUpdate = true; }
      const flag = this.flags.get(id);
      if (flag) flag.visible = false;
      const target = this.targets.get(id);
      if (target) target.root.visible = false;
      if (PIECES[id]?.kind === 'plinth') this.plinths[PIECES[id]!.side]!.visible = false;
    }
    return out;
  }

  /** How many targets a castle has left. */
  targetsLeft(side: Side) { return TARGET_IDS[side].filter(id => this.tracks.has(id)).length; }

  /** Where a body is in the world. Castle pieces are tracked in their castle's turning frame. */
  worldOf(id: number, p: Vec3): Vec3 {
    const piece = PIECES[id];
    return piece && piece.kind !== 'shaft' ? turn(piece.side, p, this.angles[piece.side]) : { x: p.x, y: p.y, z: p.z };
  }

  /** Scuffs a block each time it is hit, so players can see their work adding up. */
  scuff(id: number) {
    const slot = this.slots.get(id);
    if (slot) { slot.damage++; this.tint(slot); }
  }

  /** Marks a ball as a power shot: it glows and trails flame. */
  heat(id: number) {
    this.hot.set(id, null);
    const ball = this.balls.get(id);
    if (ball) ball.material = this.hotMat;
  }

  /** A ball's path so far. The list grows while the ball lasts. */
  trail(id: number): TrailPoint[] {
    let trail = this.trails.get(id);
    if (!trail) this.trails.set(id, (trail = []));
    return trail;
  }

  ballMaterial(id: number) { return this.hot.has(id) ? this.hotMat : this.ballMat; }

  /** A copy of a target, without its glowing ring. */
  targetModel(id: number): THREE.Object3D {
    const { root, halo } = this.targets.get(id)!, copy = root.clone();
    copy.children[root.children.indexOf(halo)]!.visible = false;
    copy.position.set(0, 0, 0);
    copy.rotation.set(0, 0, 0);
    copy.visible = true;
    return copy;
  }

  /** Where a ball fired at `side`'s castle will land, with the castle as it stands. */
  landing(side: Side, from: Vec3, dir: Vec3, speed: number) {
    const posed: Posed[] = [];
    for (const [id, { p, q }] of this.tracks) { const piece = PIECES[id]; if (piece?.side === side) posed.push({ piece, p, q }); }
    return landing(side, posed, this.angles[side], from, dir, speed);
  }

  /** Counts the blocks near a line, given in the turntable's own space. */
  blocksBetween(side: Side, from: THREE.Vector3, to: THREE.Vector3): number {
    const line = new THREE.Line3(from, to), at = new THREE.Vector3(), near = new THREE.Vector3();
    let count = 0;
    for (const [id, { p }] of this.tracks) {
      const piece = PIECES[id];
      if (!piece || piece.side !== side || !this.slots.has(id)) continue;
      at.set(p.x - castleX(side), p.y, p.z);
      line.closestPointToPoint(at, true, near);
      if (near.distanceTo(at) < Math.max(piece.hx, piece.hy, piece.hz) + 0.25) count++;
    }
    return count;
  }

  /**
   * Puts a castle back as it was at time `t`, without the balls. `standing` stands the tower back up too.
   * Call the result to undo it all.
   */
  stage(side: Side, t: number, standing: boolean): () => void {
    const moved: { track: Track; p: THREE.Vector3; q: THREE.Quaternion }[] = [];
    for (const [id, track] of this.tracks) {
      if (PIECES[id]?.side !== side || !this.slots.has(id)) continue;
      const p = track.p.clone(), q = track.q.clone();
      if (track.rewind(t)) { this.place(track); moved.push({ track, p, q }); }
    }
    const { root } = this.turrets[side], plinth = this.plinths[side]!, p = root.position.clone(), q = root.quaternion.clone(), shown = plinth.visible;
    for (const b of this.balls.values()) b.visible = false;
    if (standing) {
      const shaft = PIECES[SHAFT_ID[side]]!;
      plinth.visible = true;
      root.position.set(shaft.x, shaft.y, shaft.z);
      root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), shaft.rotY);
    }
    return () => {
      for (const { track, p, q } of moved) { track.p.copy(p); track.q.copy(q); this.place(track); }
      for (const b of this.balls.values()) b.visible = true;
      plinth.visible = shown;
      root.position.copy(p);
      root.quaternion.copy(q);
    };
  }

  ballPosition(id: number): THREE.Vector3 | undefined { return this.balls.has(id) ? this.tracks.get(id)?.p : undefined; }

  setGunner(side: Side, robot: boolean) {
    for (const o of this.turrets[side].robotParts) o.visible = robot;
    for (const o of this.turrets[side].knightParts) o.visible = !robot;
  }

  /** Where the barrel pivots, following the tower if it leans. */
  pivot(side: Side): THREE.Vector3 {
    const t = this.tracks.get(SHAFT_ID[side])!;
    return new THREE.Vector3(0, PIVOT_ABOVE_SHAFT_BOTTOM - SHAFT_HEIGHT / 2, 0).applyQuaternion(t.q).add(t.p);
  }

  // --- Drawing ---

  private tint(slot: Slot) {
    const c = slot.base.clone().multiplyScalar(Math.max(0.5, 1 - slot.damage * 0.12));
    slot.mesh.setColorAt(slot.index, c);
    slot.mesh.instanceColor!.needsUpdate = true;
  }

  private place(track: Track) {
    if (track.id >= FIRST_BALL_ID) {
      let ball = this.balls.get(track.id);
      if (!ball) {
        ball = new THREE.Mesh(this.ballGeo, this.hot.has(track.id) ? this.hotMat : this.ballMat);
        ball.castShadow = true;
        this.balls.set(track.id, ball);
        this.scene.add(ball);
      }
      ball.position.copy(track.p);
      ball.quaternion.copy(track.q);
      const last = this.hot.get(track.id);
      if (last === null || (last && last.distanceTo(track.p) > 0.4)) { this.hot.set(track.id, track.p.clone()); this.onTrail(track.p); }
      return;
    }
    const slot = this.slots.get(track.id);
    if (slot) {
      const at = track.p.clone();
      at.x -= castleX(PIECES[track.id]!.side);
      slot.mesh.setMatrixAt(slot.index, new THREE.Matrix4().compose(at, track.q, new THREE.Vector3(1, 1, 1)));
      slot.mesh.instanceMatrix.needsUpdate = true;
      const flag = this.flags.get(track.id);
      if (flag) { flag.visible = true; flag.position.copy(at); flag.quaternion.copy(track.q); }
    } else if (this.turrets && PIECES[track.id]!.kind === 'shaft') {
      const { root } = this.turrets[PIECES[track.id]!.side];
      root.position.copy(track.p);
      root.quaternion.copy(track.q);
    }
  }

  update(now: number, dt: number) {
    const t = now + (this.clock ?? 0) - RENDER_DELAY;
    for (const side of [0, 1] as const) this.tables[side].rotation.y = this.angles[side] = this.clock === null ? (now / MENU_TURN) * Math.PI * 2 : this.angleAt(side, t);
    for (const id of this.active) {
      const track = this.tracks.get(id)!;
      if (track.samples[0] && track.samples[0].t > t && id >= FIRST_BALL_ID) continue; // Not fired yet, on this clock.
      const y = track.p.y;
      const more = track.sample(t);
      this.place(track);
      const v = dt > 0 ? (y - track.p.y) / dt : track.fallSpeed; // Paused, so still falling.
      if (id < FIRST_BALL_ID && track.fallSpeed > 3.5 && v < track.fallSpeed * 0.4) {
        const p = PIECES[id]!;
        this.onThud(this.worldOf(id, track.p), track.fallSpeed, p.kind === 'shaft' ? 3 : Math.cbrt(p.hx * p.hy * p.hz) * 1.2);
        track.fallSpeed = 0;
      } else track.fallSpeed = v;
      if (!more) this.active.delete(id);
    }
    const wind = new THREE.Vector3(), facing = new THREE.Quaternion();
    for (const [id, flag] of this.flags) {
      const cloth = flag.children[1] as THREE.Mesh, pos = cloth.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) { const x = pos.getX(i); pos.setZ(i, Math.sin(now * 5 - x * 3.4 + id) * 0.14 * x); }
      pos.needsUpdate = true;
      // The cloth swings round its pole to stream downwind, whichever way the castle is turned.
      wind.copy(WIND).applyQuaternion(flag.getWorldQuaternion(facing).invert());
      cloth.rotation.y = Math.atan2(-wind.z, wind.x) + Math.sin(now * 0.9 + id) * 0.12;
    }
    for (const [id, { halo }] of this.targets) {
      const target = PIECES[id]!;
      halo.visible = this.open.has(id) && turnedAway(target.side, turn(target.side, target, this.angles[target.side])) < TARGET_CONE;
      halo.scale.setScalar(1 + 0.08 * Math.sin(now * 6));
    }
    for (const side of [0, 1] as const) {
      this.animateTurret(this.turrets[side], now + side * 1.7, pulse(now), dt);
    }
  }

  /** Makes a player's own flags see-through as they come between the camera and the enemy's castle. Without a camera, they all come back. */
  fadeFlags(side: Side, camera: THREE.Vector3 | null, dt: number) {
    const enemy = castleX((1 - side) as Side), f = Math.sign(enemy), across = new THREE.Vector3();
    for (const [id, flag] of this.flags) {
      let want = 1;
      if (camera && PIECES[id]!.side === side) {
        // How far to the side the pole and the tip of the cloth are seen, where 1 is the edge of the enemy's castle.
        const edge = TABLE_RADIUS / Math.abs(enemy - camera.x);
        const [pole, tip] = [0, 1.5].map(x => {
          flag.children[1]!.localToWorld(across.set(x, 0, 0));
          const ahead = (across.x - camera.x) * f;
          return ahead > 0.5 ? (across.z - camera.z) / ahead / edge : Infinity;
        }) as [number, number];
        const off = pole * tip < 0 ? 0 : Math.min(Math.abs(pole), Math.abs(tip));
        want = THREE.MathUtils.lerp(0.1, 1, THREE.MathUtils.smoothstep(off, 0.6, 2.4));
      }
      for (const part of flag.children as THREE.Mesh[]) {
        const m = part.material as THREE.MeshStandardMaterial;
        m.opacity += (want - m.opacity) * (1 - Math.exp(-10 * dt));
        m.depthWrite = m.opacity > 0.95;
      }
    }
  }

  private animateTurret(u: Turret, now: number, beat: number, dt: number) {
    const k = 1 - Math.exp(-14 * dt);
    u.shown += (u.aim - u.shown) * k;
    u.pitch.rotation.z = u.shown;
    u.recoil *= Math.exp(-6 * dt);
    u.barrel.position.x = -u.recoil * 0.65;
    u.glow += ((u.loaded ? 1 : 0) - u.glow) * (1 - Math.exp(-5 * dt));
    u.metal.emissiveIntensity = u.glow * (0.36 + 0.16 * beat);
    u.cheer = Math.max(0, u.cheer - dt);
    const jump = u.cheer > 0 ? Math.abs(Math.sin(now * 9)) * 0.35 : 0;
    u.hero.position.y = 0.22 + jump + Math.sin(now * 2.2) * 0.02;
    u.arms.forEach((a, i) => { a.rotation.z = u.cheer > 0 ? 2.8 + Math.sin(now * 14 + i * 2) * 0.25 : 0.9 + Math.sin(now * 2 + i) * 0.06; });
  }
}

function blockGeometry(p: Piece): THREE.BufferGeometry {
  const geo = new RoundedBoxGeometry(p.hx * 2, p.hy * 2, p.hz * 2, 2, 0.075);
  // Map the stone texture by real size, so big and small blocks share the same grain.
  const pos = geo.attributes.position!, nor = geo.attributes.normal!, uv = geo.attributes.uv!;
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)], [nx, ny, nz] = [Math.abs(nor.getX(i)), Math.abs(nor.getY(i)), Math.abs(nor.getZ(i))];
    const [u, v] = nx >= ny && nx >= nz ? [z, y] : ny >= nz ? [x, z] : [x, y];
    uv.setXY(i, u * 0.42, v * 0.42);
  }
  return geo;
}

function roofGeometry(p: Piece): THREE.BufferGeometry {
  return new THREE.ConeGeometry(p.hx * 1.12, p.hy * 2, 12);
}

function scaleUv(geo: THREE.BufferGeometry, u: number, v: number) {
  const uv = geo.attributes.uv!;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v);
}
