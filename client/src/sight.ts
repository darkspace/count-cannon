import * as THREE from 'three';
import type { Vec3 } from '../../shared/ballistics.ts';

/** The ring's radius for each metre between it and the camera, so that it looks the same size near and far. */
const SIZE = 0.017;
const PLAIN = { from: new THREE.Color(0xffffff), to: new THREE.Color(0xffffff) };
const POWER = { from: new THREE.Color(0xff6a00), to: new THREE.Color(0xffc21a) };
/** How many times a second the ring and a loaded cannon pulse. */
const BEAT = 0.9;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The beat that the ring and the glow of a power shot share, from -1 to 1. */
export const pulse = (now: number) => (calm ? 0 : Math.sin(now * BEAT * Math.PI * 2));

/** The pulsing ring, with a dot in the middle, that marks where the ball will hit. */
export class Sight {
  private root = new THREE.Group();
  private ring = new THREE.Group();
  private bright = new THREE.MeshBasicMaterial();
  private dark = new THREE.MeshBasicMaterial({ color: 0x1a1420 });

  constructor(scene: THREE.Scene) {
    for (const m of [this.bright, this.dark]) Object.assign(m, { transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false, side: THREE.DoubleSide });
    this.band(this.ring, 0.76, 1);
    this.band(this.root, 0, 0.16);
    this.root.add(this.ring);
    this.root.visible = false;
    scene.add(this.root);
  }

  /** A flat band with a dark edge, so that it shows up against pale stone, grass and sky alike. */
  private band(group: THREE.Group, inner: number, outer: number) {
    for (const [grow, paint, order] of [[0.1, this.dark, 5], [0, this.bright, 6]] as const) {
      const mesh = new THREE.Mesh(new THREE.RingGeometry(Math.max(0, inner - grow), outer + grow, 48), paint);
      mesh.renderOrder = order;
      group.add(mesh);
    }
  }

  hide() { this.root.visible = false; }

  /** Marks a spot on a wall, or on the ground, or (`faint`) one that the ball only flies past. */
  show(at: Vec3, ground: boolean, faint: boolean, power: boolean, now: number, camera: THREE.Camera) {
    const { root } = this, look = power ? POWER : PLAIN, throb = pulse(now);
    root.visible = true;
    root.position.set(at.x, at.y, at.z);
    root.scale.setScalar(Math.max(0.4, camera.position.distanceTo(root.position) * SIZE));
    // It faces the shooter on a wall. On the ground it leans back, but not so flat that it turns into a line.
    const toward = Math.sign(camera.position.x - at.x) || 1;
    root.lookAt(at.x + toward, at.y + (ground ? 1.2 : 0), at.z);
    this.bright.color.lerpColors(look.from, look.to, 0.5 + throb * 0.5);
    this.bright.opacity = faint ? 0.65 : 1;
    this.dark.opacity = this.bright.opacity * 0.75;
    this.ring.scale.setScalar(1 + throb * 0.12);
  }
}
