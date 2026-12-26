/**
 * The close detail's noise as a mipmapped texture. Sampled with anisotropic
 * filtering it stays sharp across ground seen at a slant and averages along it,
 * so it reaches far past where the noise worked out per pixel has to stop.
 */

/** Lattice cells per side; a power of two, as the shader wraps whole metres to it. */
export const GRAIN_CELLS = 64;
const SIZE = 256;
/** The stored slope is the noise's per cell, over this. */
export const GRAIN_SLOPE = 6;

/** r: steepened value noise in [-1, 1]; g, b: its slope; a: creases where it crosses zero, mean 0. */
export function createGrain(device: GPUDevice): GPUTexture {
  const lattice = new Float32Array(GRAIN_CELLS * GRAIN_CELLS);
  for (let i = 0; i < lattice.length; i++) {
    let h = Math.imul(i + 1, 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 15), 0x297a2d39);
    lattice[i] = ((h >>> 8) / 16777216) * 2 - 1;
  }
  const at = (x: number, y: number) => lattice[(y % GRAIN_CELLS) * GRAIN_CELLS + (x % GRAIN_CELLS)];

  let level = new Float32Array(SIZE * SIZE * 4);
  let creases = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const qx = ((x + 0.5) * GRAIN_CELLS) / SIZE, qy = ((y + 0.5) * GRAIN_CELLS) / SIZE;
      const cx = Math.floor(qx), cy = Math.floor(qy), tx = qx - cx, ty = qy - cy;
      const a = at(cx, cy), b = at(cx + 1, cy), c = at(cx, cy + 1), d = at(cx + 1, cy + 1);
      const ux = tx * tx * (3 - 2 * tx), uy = ty * ty * (3 - 2 * ty);
      const value = a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
      // Steepened into clumps, as terrain.wgsl does to its own noise.
      const square = value * value;
      const n = value * (1.875 - 1.25 * square + 0.375 * square * square);
      const steep = 1.875 * (1 - square) ** 2 / GRAIN_SLOPE;
      const o = 4 * (y * SIZE + x);
      level[o] = n;
      level[o + 1] = 6 * tx * (1 - tx) * (b - a + (a - b - c + d) * uy) * steep;
      level[o + 2] = 6 * ty * (1 - ty) * (c - a + (a - b - c + d) * ux) * steep;
      level[o + 3] = 1 - 2 * Math.abs(n);
      creases += level[o + 3];
    }
  }
  // Around zero, so that the coarsest mips change no brightness.
  creases /= SIZE * SIZE;
  for (let o = 3; o < level.length; o += 4) level[o] -= creases;

  const texture = device.createTexture({
    label: "ground grain",
    size: [SIZE, SIZE],
    format: "rgba8snorm",
    mipLevelCount: Math.log2(SIZE) + 1,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  for (let mip = 0, side = SIZE; side >= 1; mip++, side >>= 1) {
    const bytes = new Int8Array(level.length);
    for (let i = 0; i < level.length; i++) bytes[i] = Math.round(Math.max(-1, Math.min(1, level[i])) * 127);
    device.queue.writeTexture({ texture, mipLevel: mip }, bytes, { bytesPerRow: side * 4 }, [side, side]);
    if (side === 1) break;
    const half = side >> 1;
    const next = new Float32Array(half * half * 4);
    for (let y = 0; y < half; y++) {
      for (let x = 0; x < half; x++) {
        for (let k = 0; k < 4; k++) {
          const o = 4 * (2 * y * side + 2 * x) + k;
          next[4 * (y * half + x) + k] = (level[o] + level[o + 4] + level[o + 4 * side] + level[o + 4 * side + 4]) / 4;
        }
      }
    }
    level = next;
  }
  return texture;
}
