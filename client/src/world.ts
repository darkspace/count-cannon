import * as THREE from 'three';
import { TERRAIN_SIZE, WATER_LEVEL, plateauDistance, terrainHeight } from '../../shared/terrain.ts';
import { groundTexture, seeded, waterNormals } from './textures.ts';

const HORIZON = 0xc4e4f2;

/** Everything that is not a castle: sky, light, land, river, trees and clouds. */
export class World {
  readonly scene = new THREE.Scene();
  readonly sun = new THREE.DirectionalLight(0xfff0d0, 3.1);
  private water: THREE.MeshStandardMaterial;
  private clouds: THREE.InstancedMesh;
  private cloudPuffs: { x: number; y: number; z: number; s: number }[] = [];

  constructor() {
    this.scene.background = new THREE.Color(HORIZON);
    this.scene.fog = new THREE.Fog(HORIZON, 85, 290);
    this.scene.add(new THREE.HemisphereLight(0xd6ebff, 0xa3a272, 1.9));
    // The front walls face each other across the valley, so each needs its own soft fill light.
    for (const x of [-1, 1]) {
      const fill = new THREE.DirectionalLight(0xffe9c8, 0.8);
      fill.position.set(x, 0.45, 0.5);
      this.scene.add(fill);
    }
    this.sun.position.set(12, 58, 46);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const cam = this.sun.shadow.camera;
    cam.left = -44; cam.right = 44; cam.top = 30; cam.bottom = -30; cam.near = 10; cam.far = 130;
    this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.bias = -0.0004;
    this.scene.add(this.sun, this.sky(), this.land(), this.hills());
    this.water = this.river();
    this.trees();
    this.clouds = this.makeClouds();
  }

  private sky() {
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { sunDir: { value: this.sun.position.clone().normalize() }, horizon: { value: new THREE.Color(HORIZON) } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: `
        varying vec3 vDir; uniform vec3 sunDir; uniform vec3 horizon;
        void main(){
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0., 1.);
          vec3 c = mix(horizon, vec3(.10,.36,.78), pow(h, .6));
          float s = max(dot(d, sunDir), 0.);
          c += vec3(1.,.85,.55) * (pow(s, 900.) * 3. + pow(s, 12.) * .18);
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(420, 24, 16), material);
    mesh.renderOrder = -1;
    return mesh;
  }

  private land() {
    const n = 180;
    const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, n, n).rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)));
    geo.computeVertexNormals();
    const normal = geo.attributes.normal as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const grass = new THREE.Color(0x93bf52), lush = new THREE.Color(0x70a84a), sand = new THREE.Color(0xd8c08a), rock = new THREE.Color(0x9b8a74), yard = new THREE.Color(0xc4a878);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      c.copy(grass).lerp(lush, 0.5 + 0.5 * Math.sin(x * 0.17 + Math.sin(z * 0.13) * 2));
      c.lerp(rock, THREE.MathUtils.smoothstep(1 - normal.getY(i), 0.1, 0.28));
      c.lerp(sand, 1 - THREE.MathUtils.smoothstep(y, WATER_LEVEL + 0.2, WATER_LEVEL + 1.3));
      if (plateauDistance(x, z) === 0) c.lerp(yard, 0.75);
      c.toArray(colors, i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const map = groundTexture();
    map.repeat.set(26, 26);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 1 }));
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Far hills that close off the horizon beyond the edge of the land. */
  private hills() {
    const r = seeded(9), group = new THREE.Group();
    const geo = new THREE.IcosahedronGeometry(1, 3);
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2 + r() * 0.1, d = 140 + (i % 3) * 38 + r() * 12;
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(0.27 + r() * 0.05, 0.36, 0.38 + r() * 0.08), roughness: 1 }));
      m.position.set(Math.cos(a) * d, -8, Math.sin(a) * d);
      m.scale.set(30 + r() * 22, 16 + (i % 3) * 14 + r() * 12, 30 + r() * 22);
      group.add(m);
    }
    const plain = new THREE.Mesh(new THREE.CircleGeometry(400, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x74a044, roughness: 1 }));
    plain.position.y = -8;
    group.add(plain);
    return group;
  }

  private river() {
    const normalMap = waterNormals();
    normalMap.repeat.set(5, 28);
    const material = new THREE.MeshStandardMaterial({ color: 0x2e93b0, roughness: 0.12, metalness: 0.1, normalMap, normalScale: new THREE.Vector2(0.5, 0.5), transparent: true, opacity: 0.86 });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(44, TERRAIN_SIZE).rotateX(-Math.PI / 2), material);
    mesh.position.y = WATER_LEVEL;
    this.scene.add(mesh);
    return material;
  }

  private trees() {
    const r = seeded(4), spots: THREE.Matrix4[] = [], tints: THREE.Color[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    while (spots.length < 210) {
      const x = (r() - 0.5) * 226, z = (r() - 0.5) * 226, y = terrainHeight(x, z);
      // Keep trees off the castles and out of the line of fire.
      if (y < WATER_LEVEL + 1 || plateauDistance(x, z) < 8 || (Math.abs(z) < 17 && Math.abs(x) < 60)) continue;
      const s = 0.8 + r() * 0.9;
      spots.push(m.compose(new THREE.Vector3(x, y - 0.1, z), q.setFromAxisAngle(up, r() * 6.3), new THREE.Vector3(s, s * (0.85 + r() * 0.4), s)).clone());
      tints.push(new THREE.Color().setHSL(0.24 + r() * 0.1, 0.45 + r() * 0.15, 0.27 + r() * 0.12));
    }
    const make = (geo: THREE.BufferGeometry, color: number, from: number, to: number, tinted: boolean) => {
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true }), to - from);
      for (let i = from; i < to; i++) { mesh.setMatrixAt(i - from, spots[i]!); if (tinted) mesh.setColorAt(i - from, tints[i]!); }
      this.scene.add(mesh);
    };
    const lump = (radius: number, y: number, seed: number) => {
      const g = new THREE.IcosahedronGeometry(radius, 1), p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const k = 1 + 0.13 * Math.sin(p.getX(i) * 5 + seed) * Math.cos(p.getZ(i) * 4 + p.getY(i) * 3);
        p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.9, p.getZ(i) * k);
      }
      return g.translate(0, y, 0);
    };
    const half = 110;
    make(new THREE.CylinderGeometry(0.22, 0.34, 2.2, 6).translate(0, 1.1, 0), 0x6f4b2e, 0, spots.length, false);
    make(lump(1.7, 3.2, 1), 0xffffff, 0, half, true);
    make(new THREE.ConeGeometry(1.6, 2.8, 7).translate(0, 2.7, 0), 0xffffff, half, spots.length, true);
    make(new THREE.ConeGeometry(1.15, 2.4, 7).translate(0, 4.2, 0), 0xffffff, half, spots.length, true);
  }

  private makeClouds() {
    const r = seeded(31);
    for (let c = 0; c < 13; c++) {
      const x = (r() - 0.5) * 420, y = 58 + r() * 34, z = (r() - 0.5) * 420;
      for (let i = 0; i < 6; i++) this.cloudPuffs.push({ x: x + (i - 2.5) * 7 + r() * 4, y: y + r() * 3, z: z + (r() - 0.5) * 9, s: 5 + r() * 5 * (1 - Math.abs(i - 2.5) / 4) });
    }
    const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x9fb8c8, emissiveIntensity: 0.45, roughness: 1, fog: false }), this.cloudPuffs.length);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    return mesh;
  }

  update(time: number) {
    this.water.normalMap!.offset.set(Math.sin(time * 0.1) * 0.05, time * 0.05);
    const m = new THREE.Matrix4();
    this.cloudPuffs.forEach((p, i) => {
      const x = ((p.x + time * 1.1 + 230) % 460) - 230;
      this.clouds.setMatrixAt(i, m.makeScale(p.s, p.s * 0.55, p.s).setPosition(x, p.y, p.z));
    });
    this.clouds.instanceMatrix.needsUpdate = true;
  }
}
