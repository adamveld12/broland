/**
 * The one rule for where forest grows. density.wgsl mirrors it for the tile
 * producer; the two must change together.
 */
import { PLANET, type Vec3 } from "../contracts.ts";

/** Trees per square metre of a closed stand: one per 7 m. */
export const MAX_TREE_DENSITY = 0.02;

/** Stands and clearings, metres. */
const STAND = 140;
/** Patches of one species, metres. */
const GROVE = 320;

function mix(a: number, b: number): number {
  let h = Math.imul(a ^ Math.imul(b, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}

/** Value noise in [0, 1] on a lattice of `size` metres. */
function patch(dir: Vec3, size: number, seed: number): number {
  const k = PLANET.radius / size;
  const x = dir[0] * k, y = dir[1] * k, z = dir[2] * k;
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const dx = c & 1, dy = (c >> 1) & 1, dz = c >> 2;
    const weight = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
    sum += weight * (mix(mix(mix(seed, ix + dx), iy + dy), iz + dz) / 4294967296);
  }
  return sum;
}

export interface TreeCover {
  /** Trees per square metre, at most MAX_TREE_DENSITY. */
  density: number;
  /** Share of the trees that are conifers. */
  conifer: number;
}

const result: TreeCover = { density: 0, conifer: 0 };

/**
 * `dir` is a unit direction in surface axes, `height` metres above sea level,
 * `slope` rise over run, `temperature` in Celsius and `moisture` in [0, 1] as
 * from climateAt. The returned object is reused by the next call.
 */
export function treeCover(dir: Vec3, height: number, slope: number, temperature: number, moisture: number): TreeCover {
  // None under water, on beaches, steep rock, desert or cold ground.
  let share = smoothstep(2.5, 5, height) * (1 - smoothstep(0.55, 0.95, slope))
    * smoothstep(0.38, 0.6, moisture) * smoothstep(-3, 4, temperature);
  if (share > 0) share *= 0.12 + 0.88 * smoothstep(0.25, 0.45, patch(dir, STAND, 3));
  result.density = MAX_TREE_DENSITY * share;
  // Conifers dominate; broadleaf groves grow where it is mild.
  const warm = smoothstep(4, 20, temperature);
  result.conifer = 1 - warm * (0.15 + 0.85 * smoothstep(0.45, 0.7, patch(dir, GROVE, 11)));
  return result;
}
