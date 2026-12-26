import * as THREE from 'three';

/** Small deterministic generator, so the world looks the same on both players' screens. */
export function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise, several octaves, in 0..1. */
function noiseField(size: number, base: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 1, sum = 0;
  for (let o = 0; o < octaves; o++) {
    const cells = base << o, r = seeded(seed + o * 101);
    const grid = Float32Array.from({ length: cells * cells }, r);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells, fy = (y / size) * cells;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      let tx = fx - x0, ty = fy - y0;
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const x1 = (x0 + 1) % cells, y1 = (y0 + 1) % cells;
      const a = grid[y0 * cells + x0]!, b = grid[y0 * cells + x1]!, c = grid[y1 * cells + x0]!, d = grid[y1 * cells + x1]!;
      out[y * size + x]! += amp * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
    }
    sum += amp;
    amp *= 0.55;
  }
  for (let i = 0; i < out.length; i++) out[i]! /= sum;
  return out;
}

function toTexture(size: number, fill: (i: number, px: Uint8ClampedArray) => void, srgb: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) { fill(i, img.data); img.data[i * 4 + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function normalMap(height: Float32Array, size: number, strength: number) {
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)]!;
  return toTexture(size, (i, px) => {
    const x = i % size, y = Math.floor(i / size);
    const n = new THREE.Vector3((at(x - 1, y) - at(x + 1, y)) * strength, (at(x, y + 1) - at(x, y - 1)) * strength, 1).normalize();
    px[i * 4] = (n.x * 0.5 + 0.5) * 255; px[i * 4 + 1] = (n.y * 0.5 + 0.5) * 255; px[i * 4 + 2] = (n.z * 0.5 + 0.5) * 255;
  }, false);
}

export function stoneTextures() {
  const size = 256;
  const rough = noiseField(size, 6, 6, 11), blotch = noiseField(size, 3, 3, 47);
  // Chisel pits: only the deepest noise bites into the surface.
  const h = rough.map(v => v - Math.max(0, 0.42 - v) * 2.2);
  return {
    map: toTexture(size, (i, px) => {
      const v = 176 + (rough[i]! - 0.5) * 95 + (blotch[i]! - 0.5) * 60;
      px[i * 4] = v + 8; px[i * 4 + 1] = v + 2; px[i * 4 + 2] = v - 6;
    }, true),
    normalMap: normalMap(h, size, 7),
  };
}

export function bullseyeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas'), size = (canvas.width = canvas.height = 256), ctx = canvas.getContext('2d')!;
  [['#f7f3e8', 1], ['#d5301c', 0.8], ['#f7f3e8', 0.58], ['#d5301c', 0.37], ['#ffd23c', 0.17]].forEach(([color, r]) => {
    ctx.fillStyle = color as string;
    ctx.beginPath(); ctx.arc(size / 2, size / 2, (size / 2) * (r as number), 0, 7); ctx.fill();
  });
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function groundTexture() {
  const size = 256, n = noiseField(size, 8, 5, 5);
  return toTexture(size, (i, px) => { px.fill(196 + (n[i]! - 0.5) * 110, i * 4, i * 4 + 3); }, true);
}

export function waterNormals() {
  return normalMap(noiseField(256, 5, 4, 88), 256, 5);
}

/** Faint smears and dust, laid over the chalkboard panels in the interface. */
export function chalkDust(): string {
  const size = 256, n = noiseField(size, 3, 6, 21);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    img.data.fill(255, i * 4, i * 4 + 3);
    img.data[i * 4 + 3] = Math.max(0, n[i]! - 0.42) * 70;
  }
  ctx.putImageData(img, 0, 0);
  return `url(${canvas.toDataURL()})`;
}
