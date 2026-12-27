import type { Vec3 } from "../contracts.ts";

/** Land biomes, by climate and by the landforms and plants that go with it. */
export const BIOMES = [
  "rainforest", "savanna", "desert", "shrubland", "steppe",
  "temperateForest", "wetland", "borealForest", "tundra", "alpine",
] as const;
export type Biome = (typeof BIOMES)[number];

export type PlantForm = "tree" | "shrub" | "grass";

/**
 * Metres, y up, rooted at the origin, with stems reaching slightly below it.
 * Colours are a linear tint of the atlas texel, which is painted in sRGB: 1 leaves it as painted.
 * Cards have one face and are seen from both sides.
 */
export interface PlantMesh {
  readonly positions: Float32Array<ArrayBuffer>;
  /** Unit length. Foliage normals follow the crown, so that a crown is shaded as one volume. */
  readonly normals: Float32Array<ArrayBuffer>;
  /** Within the texture tile, 0 to 1; bark repeats. */
  readonly uvs: Float32Array<ArrayBuffer>;
  readonly colors: Float32Array<ArrayBuffer>;
  /** Per vertex: index of the tile in the atlas. */
  readonly tiles: Uint8Array<ArrayBuffer>;
  /** Per vertex: how far wind moves it, 0 at the root to 1 at the tips. */
  readonly sway: Float32Array<ArrayBuffer>;
  readonly indices: Uint16Array<ArrayBuffer>;
}

/** One texture tile: albedo in rgb, opacity in a. Tiles for foliage are cut out at half opacity. */
export interface TextureTile {
  readonly name: string;
  readonly kind: "bark" | "foliage";
  /** `rgba` is size * size * 4, row by row from the top; the colour under clear texels must match its surroundings. */
  paint(rgba: Uint8ClampedArray, size: number): void;
}

export interface PlantSpecies {
  /** Common name, for example "Scots pine". */
  readonly name: string;
  readonly form: PlantForm;
  /** Where it grows, with its share among plants of the same form there. */
  readonly biomes: Partial<Record<Biome, number>>;
  /** Range of heights of grown plants, metres. The mesh is built at the middle of it. */
  readonly height: readonly [number, number];
  /** Widest reach from the stem at the mesh's height, metres. */
  readonly reach: number;
  /** Radius of the trunk, or of a clump of stems, at the mesh's height, metres; none or 0 where nothing would stop a car. */
  readonly trunk?: number;
  /** Metres between neighbours in a dense stand. */
  readonly spacing: number;
  /** Mean colour of the whole plant from above, for shading it from far away. */
  readonly tint: Vec3;
  /** Deterministic. Detail 0 is for close up; 1 for the middle distance, with at most a quarter of its triangles. */
  build(seed: number, detail: 0 | 1): PlantMesh;
}
