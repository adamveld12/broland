// The hash and the gradient noise here must stay bit-for-bit (hash) and
// formula-for-formula (noise, sampleSlope / noise_slope) in step with terrain.wgsl.

export function hash(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f) ^ seed;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

function corner(x: number, y: number, z: number, seed: number, dx: number, dy: number, dz: number): number {
  const h = hash(x, y, z, seed);
  return (
    ((h & 1023) / 511.5 - 1) * dx +
    (((h >>> 10) & 1023) / 511.5 - 1) * dy +
    (((h >>> 20) & 1023) / 511.5 - 1) * dz
  );
}

/** One noise lattice: wavelength in metres, hash seed and lattice shift. */
export interface Octave {
  readonly wavelength: number;
  readonly seed: number;
  readonly shift: readonly [number, number, number];
}

export function makeOctave(wavelength: number, seed: number): Octave {
  const shift = (i: number): number => hash(i, 17, 31, seed) / 4294967296;
  return { wavelength, seed, shift: [shift(0), shift(1), shift(2)] };
}

/** An octave's noise at a point in metres; `salt` picks an unrelated field on the same lattice. */
export function sample(o: Octave, x: number, y: number, z: number, salt = 0): number {
  const k = 1 / o.wavelength;
  return noise(x * k + o.shift[0], y * k + o.shift[1], z * k + o.shift[2], o.seed ^ Math.imul(salt, 0x9e3779b1));
}

/** As `sample`, also writing the noise's change per metre along x, y and z to `out`. */
export function sampleSlope(o: Octave, x: number, y: number, z: number, out: Float64Array, salt = 0): number {
  const seed = o.seed ^ Math.imul(salt, 0x9e3779b1);
  const k = 1 / o.wavelength;
  const px = x * k + o.shift[0], py = y * k + o.shift[1], pz = z * k + o.shift[2];
  const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
  const a = px - ix, b = py - iy, c = pz - iz;
  const u = a * a * a * (a * (a * 6 - 15) + 10);
  const v = b * b * b * (b * (b * 6 - 15) + 10);
  const w = c * c * c * (c * (c * 6 - 15) + 10);
  // Unrolled like `noise`: heightAt calls this a dozen times in mountains.
  const n000 = slopeCorner(ix, iy, iz, seed, a, b, c, 0);
  const n100 = slopeCorner(ix + 1, iy, iz, seed, a - 1, b, c, 1);
  const n010 = slopeCorner(ix, iy + 1, iz, seed, a, b - 1, c, 2);
  const n110 = slopeCorner(ix + 1, iy + 1, iz, seed, a - 1, b - 1, c, 3);
  const n001 = slopeCorner(ix, iy, iz + 1, seed, a, b, c - 1, 4);
  const n101 = slopeCorner(ix + 1, iy, iz + 1, seed, a - 1, b, c - 1, 5);
  const n011 = slopeCorner(ix, iy + 1, iz + 1, seed, a, b - 1, c - 1, 6);
  const n111 = slopeCorner(ix + 1, iy + 1, iz + 1, seed, a - 1, b - 1, c - 1, 7);
  const x00 = n000 + (n100 - n000) * u, x10 = n010 + (n110 - n010) * u;
  const x01 = n001 + (n101 - n001) * u, x11 = n011 + (n111 - n011) * u;
  const y0 = x00 + (x10 - x00) * v, y1 = x01 + (x11 - x01) * v;
  // The corners' gradients blended, plus what the blend weights themselves add.
  for (let i = 0; i < 3; i++) {
    const at = 8 * i;
    const g00 = corners[at] + (corners[at + 1] - corners[at]) * u;
    const g10 = corners[at + 2] + (corners[at + 3] - corners[at + 2]) * u;
    const g01 = corners[at + 4] + (corners[at + 5] - corners[at + 4]) * u;
    const g11 = corners[at + 6] + (corners[at + 7] - corners[at + 6]) * u;
    const low = g00 + (g10 - g00) * v;
    out[i] = low + (g01 + (g11 - g01) * v - low) * w;
  }
  const e0 = n100 - n000 + (n110 - n010 - n100 + n000) * v, e1 = n101 - n001 + (n111 - n011 - n101 + n001) * v;
  const f0 = x10 - x00, f1 = x11 - x01;
  out[0] = 1.5 * k * (out[0] + (e0 + (e1 - e0) * w) * 30 * a * a * (a - 1) * (a - 1));
  out[1] = 1.5 * k * (out[1] + (f0 + (f1 - f0) * w) * 30 * b * b * (b - 1) * (b - 1));
  out[2] = 1.5 * k * (out[2] + (y1 - y0) * 30 * c * c * (c - 1) * (c - 1));
  return 1.5 * (y0 + (y1 - y0) * w);
}

/** The gradients of sampleSlope's corners: x, y and z, eight each. */
const corners = new Float64Array(24);

function slopeCorner(x: number, y: number, z: number, seed: number, dx: number, dy: number, dz: number, at: number): number {
  const h = hash(x, y, z, seed);
  const gx = (h & 1023) / 511.5 - 1, gy = ((h >>> 10) & 1023) / 511.5 - 1, gz = ((h >>> 20) & 1023) / 511.5 - 1;
  corners[at] = gx;
  corners[at + 8] = gy;
  corners[at + 16] = gz;
  return gx * dx + gy * dy + gz * dz;
}

/** Gradient noise on the integer lattice, roughly in [-1, 1]. */
export function noise(px: number, py: number, pz: number, seed: number): number {
  const x = Math.floor(px), y = Math.floor(py), z = Math.floor(pz);
  const a = px - x, b = py - y, c = pz - z;
  const u = a * a * a * (a * (a * 6 - 15) + 10);
  const v = b * b * b * (b * (b * 6 - 15) + 10);
  const w = c * c * c * (c * (c * 6 - 15) + 10);
  const n000 = corner(x, y, z, seed, a, b, c);
  const n100 = corner(x + 1, y, z, seed, a - 1, b, c);
  const n010 = corner(x, y + 1, z, seed, a, b - 1, c);
  const n110 = corner(x + 1, y + 1, z, seed, a - 1, b - 1, c);
  const n001 = corner(x, y, z + 1, seed, a, b, c - 1);
  const n101 = corner(x + 1, y, z + 1, seed, a - 1, b, c - 1);
  const n011 = corner(x, y + 1, z + 1, seed, a, b - 1, c - 1);
  const n111 = corner(x + 1, y + 1, z + 1, seed, a - 1, b - 1, c - 1);
  const x00 = n000 + (n100 - n000) * u, x10 = n010 + (n110 - n010) * u;
  const x01 = n001 + (n101 - n001) * u, x11 = n011 + (n111 - n011) * u;
  const y0 = x00 + (x10 - x00) * v, y1 = x01 + (x11 - x01) * v;
  return (y0 + (y1 - y0) * w) * 1.5;
}
