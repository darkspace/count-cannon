import * as THREE from 'three';
import type { Vec3 } from '../../shared/ballistics.ts';

const MAX = 1400;
const CHIPS = 160;

interface Burst { count: number; color: number[]; size: number; grow: number; speed: number; up: number; life: number; gravity: number; drag: number; spread: number; alpha: number }

/** Smoke, dust, splashes, confetti and stone chips. Purely for show; the server never sees them. */
export class Effects {
  shake = 0;
  private p = { pos: new Float32Array(MAX * 3), vel: new Float32Array(MAX * 3), col: new Float32Array(MAX * 4), size: new Float32Array(MAX), info: new Float32Array(MAX * 6) };
  private head = 0;
  private points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private chips: THREE.InstancedMesh;
  private chip = Array.from({ length: CHIPS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), s: 0, life: 0 }));
  private chipHead = 0;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.p.pos, 3));
    geo.setAttribute('tint', new THREE.BufferAttribute(this.p.col, 4));
    geo.setAttribute('size', new THREE.BufferAttribute(this.p.size, 1));
    this.points = new THREE.Points(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { scale: { value: 500 } },
      vertexShader: `attribute vec4 tint; attribute float size; uniform float scale; varying vec4 vTint;
        void main(){ vTint = tint; vec4 mv = modelViewMatrix * vec4(position,1.); gl_Position = projectionMatrix * mv; gl_PointSize = size * scale / max(.1, -mv.z); }`,
      fragmentShader: `varying vec4 vTint;
        void main(){ vec2 d = gl_PointCoord - .5; float r = length(d) * 2.; float a = vTint.a * (1. - smoothstep(.45, 1., r)); if (a < .01) discard;
          gl_FragColor = vec4(vTint.rgb * (1. - .22 * (d.y + .5)), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.points.frustumCulled = false;
    this.chips = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.14, 0), new THREE.MeshStandardMaterial({ color: 0xb7a78e, roughness: 1, flatShading: true }), CHIPS);
    this.chips.frustumCulled = false;
    scene.add(this.points, this.chips);
  }

  set visible(on: boolean) { this.points.visible = this.chips.visible = on; }

  setViewport(heightPx: number, fov: number) {
    this.points.material.uniforms.scale!.value = heightPx / (2 * Math.tan((fov * Math.PI) / 360));
  }

  private burst(at: Vec3, dir: Vec3, b: Burst) {
    const c = new THREE.Color();
    for (let n = 0; n < b.count; n++) {
      const i = this.head++ % MAX;
      const rnd = () => (Math.random() - 0.5) * 2;
      this.p.pos.set([at.x + rnd() * b.spread, at.y + rnd() * b.spread, at.z + rnd() * b.spread], i * 3);
      const k = b.speed * (0.4 + Math.random() * 0.6);
      this.p.vel.set([dir.x * k + rnd() * b.speed * 0.35, dir.y * k + Math.random() * b.up, dir.z * k + rnd() * b.speed * 0.35], i * 3);
      c.set(b.color[Math.floor(Math.random() * b.color.length)]!).multiplyScalar(0.9 + Math.random() * 0.2);
      this.p.col.set([c.r, c.g, c.b, b.alpha], i * 4);
      const life = b.life * (0.6 + Math.random() * 0.6);
      this.p.info.set([life, life, b.size * (0.6 + Math.random() * 0.8), b.grow, b.gravity, b.drag], i * 6);
    }
  }

  muzzle(at: Vec3, dir: Vec3, power = false) {
    const k = power ? 1.9 : 1;
    this.burst(at, dir, { count: 14 * k, color: [0xfff1b0, 0xffb84a, 0xff7a2e], size: 0.8 * k, grow: 1.5, speed: 13 * k, up: 1, life: 0.22 * k, gravity: 0, drag: 5, spread: 0.15, alpha: 1 });
    this.burst(at, dir, { count: 26 * k, color: [0xf4f1ea, 0xd9d5cc, 0xc3bfb7], size: 0.9 * k, grow: 2.6, speed: 9, up: 1.5, life: 1.5, gravity: -0.6, drag: 3, spread: 0.25, alpha: 0.75 });
  }
  /** Flames left behind a power shot. */
  trail(at: Vec3) {
    this.burst(at, { x: 0, y: 0, z: 0 }, { count: 5, color: [0xfff1b0, 0xffb84a, 0xff6a1e], size: 0.75, grow: -0.6, speed: 0.8, up: 0.6, life: 0.4, gravity: -1, drag: 1, spread: 0.3, alpha: 0.9 });
  }
  impact(at: Vec3, from: Vec3, power: number) {
    this.burst(at, from, { count: Math.round(12 + 16 * power), color: [0xd8c9ab, 0xbfae91, 0xe6dbc4], size: 0.7, grow: 2.2, speed: 6 * power, up: 3, life: 1.3, gravity: 1.2, drag: 2.5, spread: 0.3, alpha: 0.7 });
    this.throwChips(at, from, Math.round(10 * power), 7 * power);
  }
  sparks(at: Vec3, from: Vec3) {
    this.burst(at, from, { count: 26, color: [0xfff3b8, 0xffc548, 0xff9430], size: 0.2, grow: 0, speed: 13, up: 5, life: 0.6, gravity: 14, drag: 0.6, spread: 0.1, alpha: 1 });
  }
  dust(at: Vec3, size: number) {
    this.burst(at, { x: 0, y: 0.1, z: 0 }, { count: Math.round(5 + size * 5), color: [0xcdbb9a, 0xb9a888], size: 0.8 * size, grow: 1.8, speed: 3.5, up: 1.6, life: 1.4, gravity: 0, drag: 2.5, spread: 0.6 * size, alpha: 0.5 });
  }
  splash(at: Vec3) {
    this.burst(at, { x: 0, y: 1, z: 0 }, { count: 44, color: [0xffffff, 0xbfe7f2, 0x8fd2e6], size: 0.4, grow: 0.5, speed: 9, up: 5, life: 1.1, gravity: 15, drag: 0.4, spread: 0.4, alpha: 0.9 });
  }
  /** Splintered wood and a flash, as a target bursts. */
  splinters(at: Vec3) {
    this.burst(at, { x: 0, y: 1, z: 0 }, { count: 40, color: [0x8a5a33, 0xb98350, 0xd5301c, 0xf7f3e8], size: 0.26, grow: 0, speed: 12, up: 6, life: 1.4, gravity: 12, drag: 0.5, spread: 0.6, alpha: 1 });
    this.burst(at, { x: 0, y: 1, z: 0 }, { count: 16, color: [0xffffff, 0xfff1b0, 0xffd23c], size: 1.8, grow: 1.2, speed: 5, up: 3, life: 0.35, gravity: 0, drag: 3, spread: 0.5, alpha: 0.9 });
  }
  confetti(at: Vec3, amount = 1) {
    this.burst(at, { x: 0, y: 1, z: 0 }, { count: 90 * amount, color: [0xffd95e, 0xff7d9a, 0x74c4ff, 0x97e07c, 0xffffff], size: 0.34, grow: 0, speed: 11, up: 5, life: 3.6, gravity: 4, drag: 1, spread: 2.5, alpha: 1 });
  }

  private throwChips(at: Vec3, dir: Vec3, count: number, speed: number) {
    for (let n = 0; n < count; n++) {
      const c = this.chip[this.chipHead++ % CHIPS]!;
      c.p.copy(at as THREE.Vector3);
      c.v.set(dir.x + (Math.random() - 0.5) * 1.4, dir.y + Math.random() * 1.1, dir.z + (Math.random() - 0.5) * 1.4).multiplyScalar(speed * (0.4 + Math.random() * 0.7));
      c.s = 0.5 + Math.random() * 1.2;
      c.life = 1.6;
    }
  }

  update(dt: number) {
    const { pos, vel, col, size, info } = this.p;
    for (let i = 0; i < MAX; i++) {
      const life = info[i * 6]!;
      if (life <= 0) { size[i] = 0; continue; }
      info[i * 6] = life - dt;
      const age = 1 - life / info[i * 6 + 1]!, drag = Math.exp(-info[i * 6 + 5]! * dt);
      vel[i * 3]! *= drag; vel[i * 3 + 1] = vel[i * 3 + 1]! * drag - info[i * 6 + 4]! * dt; vel[i * 3 + 2]! *= drag;
      for (let k = 0; k < 3; k++) pos[i * 3 + k]! += vel[i * 3 + k]! * dt;
      size[i] = info[i * 6 + 2]! * (1 + info[i * 6 + 3]! * age);
      col[i * 4 + 3]! *= 1 - dt * (age > 0.35 ? 2.6 / info[i * 6 + 1]! : 0);
    }
    for (const a of ['position', 'tint', 'size']) this.points.geometry.attributes[a]!.needsUpdate = true;

    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    this.chip.forEach((c, i) => {
      if (c.life > 0) {
        c.life -= dt; c.v.y -= 14 * dt; c.p.addScaledVector(c.v, dt);
        c.r.x += dt * 9; c.r.z += dt * 7;
      }
      this.chips.setMatrixAt(i, m.compose(c.p, q.setFromEuler(c.r), s.setScalar(c.life > 0 ? c.s * Math.min(1, c.life * 3) : 0)));
    });
    this.chips.instanceMatrix.needsUpdate = true;
    this.shake *= Math.exp(-5 * dt);
  }
}
