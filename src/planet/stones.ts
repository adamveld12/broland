/**
 * The stones, clods and tufts finer than the terrain's octaves: a height about
 * the ground, which the terrain's close blocks draw (stone_field() in
 * src/terrain/terrain.wgsl). Plants stand on all of it, collision only on the
 * coarsest shapes. The same noise at the same point of the sea-level sphere in
 * both.
 */

/** Per biome, in BIOMES' order: metres from the lowest to the highest, and how ridged. As STONES in terrain.wgsl of src/planet. */
export const STONE_HEIGHT = [0.08, 0.07, 0.08, 0.12, 0.09, 0.08, 0.03, 0.12, 0.12, 0.4];
export const STONE_RIDGED = [0.2, 0.3, 0.6, 0.7, 0.4, 0.2, 0, 0.5, 0.6, 1];
/** In mountains, whatever grows there. */
export const MOUNTAIN_STONES = 0.4;
/** Cells a metre and share of the height, coarsest first. */
const OCTAVES: readonly (readonly [number, number])[] = [[1, 0.6], [2, 0.28], [4, 0.12]];

/** As cell_hash of terrain.wgsl. */
function cellHash(x: number, y: number, z: number): number {
  let h = Math.imul(Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 15), 0x297a2d39);
  return (h >>> 8) / 16777216;
}

/** As detail_noise of terrain.wgsl, without the slope: value noise in [-1, 1] on a tilted lattice. */
function lattice(x: number, y: number, z: number): number {
  const a = (2 * x + y + 2 * z) / 3, b = (-2 * x + 2 * y + z) / 3, c = (-x - 2 * y + 2 * z) / 3;
  const i = Math.floor(a), j = Math.floor(b), k = Math.floor(c);
  const s = (t: number) => t * t * (3 - 2 * t);
  const u = s(a - i), v = s(b - j), w = s(c - k);
  const mix = (p: number, q: number, t: number) => p + (q - p) * t;
  const row = (dy: number, dz: number) => mix(cellHash(i, j + dy, k + dz), cellHash(i + 1, j + dy, k + dz), u);
  return 2 * mix(mix(row(0, 0), row(1, 0), v), mix(row(0, 1), row(1, 1), v), w) - 1;
}

/**
 * Metres above the ground, below it if negative, at a point in metres on the
 * sea-level sphere, for stones `height` tall, of the `octaves` coarsest shapes.
 * Each shape is taken about its mean, so that fading it out moves no ground.
 */
export function stones(x: number, y: number, z: number, height: number, ridged: number, octaves = OCTAVES.length): number {
  const mean = 0.5 + 0.03 * ridged;
  let sum = 0;
  for (let i = 0; i < octaves; i++) {
    const [perMetre, share] = OCTAVES[i];
    const n = lattice(x * perMetre, y * perMetre, z * perMetre);
    const soft = 0.5 + 0.5 * n, sharp = (1 - Math.abs(n)) ** 2;
    sum += share * (soft + (sharp - soft) * ridged - mean);
  }
  return height * sum;
}
