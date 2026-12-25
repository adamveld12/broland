/** Fills a tile's painted samples for paint.wgsl. */
import { TILE_QUADS, TILE_TEXELS, type TileId } from "../contracts.ts";
import { BIOME, CALM, CHANNELS, DENSITY, HEIGHT, MOISTURE, TEMPERATURE } from "../paint/channels.ts";

import { cubeDirection } from "../cube.ts";
import { sampledLevel, type PaintStore } from "../paint/store.ts";

/** Vertices per side of the producer's grid. */
const GRID = TILE_TEXELS + 4;
const WORDS = 9;
export const PAINT_GRID_BYTES = GRID * GRID * 2 * WORDS * 4;

const AREA = GRID * GRID;
/** The shader's shares and offsets in its order, as snorm16, with what 1 stands for. */
const SHORTS: readonly (readonly [number, number])[] = [
  [TEMPERATURE, 100], [MOISTURE, 2], [DENSITY, 1], [DENSITY + 1, 1], ...Array.from({ length: 10 }, (_, n) => [BIOME + n, 1] as const),
];

const planes = new Float32Array(CHANNELS * AREA);
const sample = new Float32Array(CHANNELS);
const dir: [number, number, number] = [0, 0, 0];
const lo: [number, number] = [0, 0], hi: [number, number] = [0, 0];

export function fillPaintGrid(paint: PaintStore, tile: TileId, floats: Float32Array, shorts: Int16Array): void {
  const size = 2 / 2 ** tile.level;
  const quad = size / TILE_QUADS;
  // Vertex (-4, -4) of the tile's 64 quads, as in terrain.wgsl.
  const u = -1 + tile.x * size - 4 * quad, v = -1 + tile.y * size - 4 * quad;
  // Vertices past the face's edge belong to a neighbouring face.
  for (const [axis, start] of [u, v].entries()) {
    lo[axis] = Math.max(0, Math.ceil((-1 - start) / quad));
    hi[axis] = Math.min(GRID - 1, Math.floor((1 - start) / quad));
  }
  const parent = Math.max(0, tile.level - 1);
  const shared = sampledLevel(parent) === sampledLevel(tile.level);
  let mask = 0;
  floats.fill(0);
  for (let lod = 0; lod < 2; lod++) {
    const level = lod === 0 ? tile.level : parent;
    // Where the parent samples the same paint level, the first samples serve both.
    if (lod === 0 || !shared) {
      mask = paint.sampleGrid(tile.face, u, v, quad, GRID, lo, hi, level, planes);
      for (let j = 0; j < GRID; j++) {
        for (let i = 0; i < GRID; i++) {
          if (i >= lo[0] && i <= hi[0] && j >= lo[1] && j <= hi[1]) continue;
          if (!paint.sample(cubeDirection(tile.face, u + i * quad, v + j * quad, dir), level, sample)) sample.fill(0);
          for (let c = 0; c < CHANNELS; c++) {
            if (!(mask & (1 << c))) {
              if (sample[c] === 0) continue;
              planes.fill(0, c * AREA, (c + 1) * AREA);
              mask |= 1 << c;
            }
            planes[c * AREA + j * GRID + i] = sample[c];
          }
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
