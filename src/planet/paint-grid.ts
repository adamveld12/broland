/** Fills a tile's painted samples for paint.wgsl. */
import { FACE_U, FACE_V, TILE_QUADS, TILE_TEXELS, type TileId, type Vec3 } from "../contracts.ts";
import { BIOME, CALM, CHANNELS, DENSITY, HEIGHT, MOISTURE, TEMPERATURE } from "../paint/channels.ts";

import { cubeDirection, faceOf, project } from "../cube.ts";
import { FINEST, sampledLevel, type PaintStore } from "../paint/store.ts";

/** Vertices per side of the producer's grid. */
const GRID = TILE_TEXELS + 4;
const WORDS = 11;
export const PAINT_GRID_BYTES = GRID * GRID * 2 * WORDS * 4;
/**
 * How far along each axis of the face the painted slope is measured, in
 * cube-face units: about 200 m. Gullies start about that far from a crest.
 */
const REACH = 2 ** -15;

const AREA = GRID * GRID;
/** The shader's shares and offsets in its order, as snorm16, with what 1 stands for. */
const SHORTS: readonly (readonly [number, number])[] = [
  [TEMPERATURE, 100], [MOISTURE, 2], [DENSITY, 1], [DENSITY + 1, 1], ...Array.from({ length: 10 }, (_, n) => [BIOME + n, 1] as const),
];

const planes = new Float32Array(CHANNELS * AREA);
const sample = new Float32Array(CHANNELS);
const dir: [number, number, number] = [0, 0, 0];
const lo: [number, number] = [0, 0], hi: [number, number] = [0, 0];
/** Planes of the samples beside the vertices, and the heights along u and along v. */
const beside = new Float32Array(CHANNELS * AREA);
const sides = new Float32Array(2 * AREA);
const SIDES: readonly (readonly [number, number])[] = [[REACH, 0], [0, REACH]];

/** Metres per cube-face unit along u at (u, v); swap them for along v. */
const metres = (radius: number, u: number, v: number): number => (radius * Math.sqrt(1 + v * v)) / (1 + u * u + v * v);

/** Samples every vertex of the grid into `out`; returns the mask of the planes that hold anything. */
function sampleVertices(
  paint: PaintStore, face: number, u: number, v: number, quad: number, level: number, out: Float32Array,
): number {
  // Vertices past the face's edge belong to a neighbouring face.
  for (const [axis, start] of [u, v].entries()) {
    lo[axis] = Math.max(0, Math.ceil((-1 - start) / quad));
    hi[axis] = Math.min(GRID - 1, Math.floor((1 - start) / quad));
  }
  let mask = paint.sampleGrid(face, u, v, quad, GRID, lo, hi, level, out);
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      if (i >= lo[0] && i <= hi[0] && j >= lo[1] && j <= hi[1]) continue;
      if (!paint.sample(cubeDirection(face, u + i * quad, v + j * quad, dir), level, sample)) sample.fill(0);
      for (let c = 0; c < CHANNELS; c++) {
        if (!(mask & (1 << c))) {
          if (sample[c] === 0) continue;
          out.fill(0, c * AREA, (c + 1) * AREA);
          mask |= 1 << c;
        }
        out[c * AREA + j * GRID + i] = sample[c];
      }
    }
  }
  return mask;
}

function paintedHeight(paint: PaintStore, face: number, u: number, v: number): number {
  return paint.sample(cubeDirection(face, u, v, dir), FINEST, sample) ? sample[HEIGHT] : 0;
}

/** Adds `along` times the unit tangent towards `side` to `slope`. */
function addAlong(at: Vec3, side: Vec3, along: number, slope: Float64Array): void {
  const up = at[0] * side[0] + at[1] * side[1] + at[2] * side[2];
  const scale = along / Math.sqrt(1 - up * up);
  for (let k = 0; k < 3; k++) slope[k] += scale * (side[k] - at[k] * up);
}

/**
 * Adds the rise per metre of the painted height, `height` at `at`, to `slope`,
 * as the tiles' vertices get it: the gullies of painted mountains run down it.
 */
export function addPaintedSlope(radius: number, paint: PaintStore, at: Vec3, height: number, weight: number, slope: Float64Array): void {
  const face = faceOf(at[0], at[1], at[2]);
  const { u, v } = project(face, at);
  addAlong(at, FACE_U[face], (paintedHeight(paint, face, u + REACH, v) - height) * weight / (REACH * metres(radius, u, v)), slope);
  addAlong(at, FACE_V[face], (paintedHeight(paint, face, u, v + REACH) - height) * weight / (REACH * metres(radius, v, u)), slope);
}

export function fillPaintGrid(radius: number, paint: PaintStore, tile: TileId, floats: Float32Array, shorts: Int16Array): void {
  const size = 2 / 2 ** tile.level;
  const quad = size / TILE_QUADS;
  // Vertex (-4, -4) of the tile's 64 quads, as in terrain.wgsl.
  const u = -1 + tile.x * size - 4 * quad, v = -1 + tile.y * size - 4 * quad;
  const parent = Math.max(0, tile.level - 1);
  const shared = sampledLevel(parent) === sampledLevel(tile.level);
  // Coarser tiles are too coarse for any gully.
  const carved = quad * radius < 1024;
  let mask = 0;
  floats.fill(0);
  for (let lod = 0; lod < 2; lod++) {
    const level = lod === 0 ? tile.level : parent;
    // Where the parent samples the same paint level, the first samples serve both.
    if (lod === 0 || !shared) {
      mask = sampleVertices(paint, tile.face, u, v, quad, level, planes);
      if (carved && mask & (1 << HEIGHT)) {
        for (const [n, [du, dv]] of SIDES.entries()) {
          const heights = sampleVertices(paint, tile.face, u + du, v + dv, quad, level, beside) & (1 << HEIGHT);
          if (heights) sides.set(beside.subarray(HEIGHT * AREA, (HEIGHT + 1) * AREA), n * AREA);
          else sides.fill(0, n * AREA, (n + 1) * AREA);
        }
      }
    }
    if (carved && mask & (1 << HEIGHT)) {
      for (let j = 0; j < GRID; j++) {
        for (let i = 0; i < GRID; i++) {
          const at = j * GRID + i, a = u + i * quad, b = v + j * quad;
          const height = planes[HEIGHT * AREA + at];
          floats[(at * 2 + lod) * WORDS + 9] = (sides[at] - height) / (REACH * metres(radius, a, b));
          floats[(at * 2 + lod) * WORDS + 10] = (sides[AREA + at] - height) / (REACH * metres(radius, b, a));
        }
      }
    }
    // Calm scales the whole natural height, so it needs all its bits.
    for (const [word, c] of [HEIGHT, CALM].entries()) {
      if (!(mask & (1 << c))) continue;
      for (let at = 0; at < AREA; at++) floats[(at * 2 + lod) * WORDS + word] = planes[c * AREA + at];
    }
    for (let n = 0; n < SHORTS.length; n++) {
      const [c, range] = SHORTS[n];
      if (!(mask & (1 << c))) continue;
      const scale = 32767 / range;
      for (let at = 0; at < AREA; at++) shorts[((at * 2 + lod) * WORDS + 2) * 2 + n] = planes[c * AREA + at] * scale;
    }
  }
}
