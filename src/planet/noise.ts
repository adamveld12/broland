// The hash and the gradient noise here must stay bit-for-bit (hash) and
// formula-for-formula (noise) in step with terrain.wgsl.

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
