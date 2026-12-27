/**
 * The trees of src/plants as discs in the tiles' cover map: what discs.wgsl
 * needs to place them where they stand.
 */
import type { Body } from "../bodies/body.ts";
import type { TileId } from "../contracts.ts";
import { SPECIES } from "../flora/index.ts";
import { cellsPerFace, LAYER_TREE, LAYERS } from "../plants/place.ts";
import { BIOMES } from "../planet/biomes.ts";
import { BLOOMS, float, GROWTH, MIXES, spacingOf } from "./density.ts";
import shader from "./discs.wgsl" with { type: "text" };

const TREES = LAYERS[LAYER_TREE];
/** Bytes of `struct forest_Tile`. */
export const DISC_TILE_BYTES = 64;

/** Per entry of density.wgsl's forest_species. */
const crowns = MIXES.tree.flatMap(({ ids }) => ids.map((id) => {
  const { reach, height: [low, high], name } = SPECIES[id];
  const spacing = spacingOf(id);
  return {
    area: Math.min(spacing * spacing, 0.6 * Math.PI * reach * reach),
    thinning: Math.min(1, (TREES.size / (TREES.side * spacing)) ** 2),
    spread: (2 * (high - low)) / (high + low),
    bloom: BLOOMS.includes(name) ? 1 : 0,
  };
}));

export const DISCS_WGSL: string = [
  `const forest_density = array<f32, ${BIOMES.length}>(${BIOMES.map((biome) => float(GROWTH[biome].tree)).join(", ")});`,
  `const forest_crown = array<vec4f, ${crowns.length}>(${crowns.map((c) => `vec4f(${[c.area, c.thinning, c.spread, c.bloom].map(float).join(", ")})`).join(", ")});`,
  shader,
].join("\n");

/** Writes a tile's `struct forest_Tile` at `offset` bytes. */
export function writeDiscTile(body: Body, tile: TileId, data: ArrayBuffer, offset: number): void {
  /** Placement candidates along a face. */
  const candidates = cellsPerFace(body.radius, TREES) * TREES.side;
  const f = new Float32Array(data, offset, DISC_TILE_BYTES / 4);
  const size = 2 / 2 ** tile.level, quad = size / 64;
  const u = -1 + (tile.x + 0.5) * size, v = -1 + (tile.y + 0.5) * size;
  // Candidates lie evenly in the angle atan(u), not in u.
  const scale = (2 * candidates) / Math.PI;
  const at = (w: number): number => (Math.atan(w) * 4 / Math.PI + 1) * 0.5 * candidates;
  const rate = (w: number): number => scale / (1 + w * w);
  const bend = (w: number): number => -scale * w * quad * quad / (1 + w * w) ** 2;
  const i = Math.floor(at(u)), j = Math.floor(at(v));
  new Int32Array(data, offset, 2).set([i, j]);
  // The first step of place.ts's hash: seed, then layer and face.
  let h = Math.imul(body.seed ^ Math.imul(TREES.id * 8 + tile.face, 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  new Uint32Array(data, offset, 3)[2] = (h ^ (h >>> 16)) >>> 0;
  f[4] = at(u) - i;
  f[5] = at(v) - j;
  f[6] = rate(u) * quad;
  f[7] = rate(v) * quad;
  f[8] = bend(u);
  f[9] = bend(v);
  // Squared metres per candidate, at the tile's centre.
  const k = (body.radius / (1 + u * u + v * v)) ** 2;
  f[12] = (k * (1 + v * v)) / rate(u) ** 2;
  f[13] = (-k * u * v) / (rate(u) * rate(v));
  f[14] = (k * (1 + u * u)) / rate(v) ** 2;
}
